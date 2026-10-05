/**
 * Workflow execution engine.
 *
 * Takes a workflow (nodes + edges), a credentials map, and a trigger payload.
 * Executes nodes in topological order, passing context between them.
 *
 * Context object accumulates throughout execution:
 *   { triggerPayload: {...}, [nodeId]: nodeOutput, ... }
 */

import { logExecution, startExecution, updateAgentInstance, getAgentInstance, getSubscription, BUILTIN_AGENTS_BY_ID } from '../data/store.js';
import { createApproval, decideApproval, clearResumeState } from '../data/approvals.js';
import { getAllCredentials } from '../data/credentials.js';
import { saveContact } from '../data/contacts.js';
import { logUsage } from '../data/usage.js';
import { listMemory } from '../data/memory.js';
import { getCompany } from '../data/company.js';
import { findDisconnectedNodes } from '../lib/graphUtils.js';
import {
  runAiNode,
  runSmsNode,
  runEmailNode,
  runSheetsNode,
  runCalendarNode,
  runSlackNode,
  runScrapeNode,
  runWaitNode,
  runCrmNode,
  runShopifyNode,
  runMemoryWriteNode,
  runMemoryReadNode,
  runWebSearchNode,
  runWebFetchNode,
  runRssFetchNode,
  runMcpActionNode,
  runVoiceCallNode,
  runHubspotDealNode,
  runCreateInvoiceNode,
  runTagContactNode,
  runSendReportNode,
  evaluateCondition,
  runGenerateMediaNode,
} from './integrations.js';

// ── Execution limits ──────────────────────────────────────────────────────────
const EXECUTION_TIMEOUT_MS    = parseInt(process.env.AGENT_TIMEOUT_MS)      || 120_000; // 2 min
const MAX_CONCURRENT_PER_USER = parseInt(process.env.MAX_AGENT_CONCURRENCY) || 5;
const MAX_SUB_AGENT_DEPTH     = 5;

// In-memory per-user concurrency counter (Redis for multi-instance)
const activeRuns = new Map(); // uid → count

function acquireRun(uid) {
  const n = activeRuns.get(uid) || 0;
  if (n >= MAX_CONCURRENT_PER_USER) return false;
  activeRuns.set(uid, n + 1);
  return true;
}

function releaseRun(uid) {
  const n = activeRuns.get(uid) || 1;
  if (n <= 1) activeRuns.delete(uid);
  else activeRuns.set(uid, n - 1);
}

// ── Human-in-the-loop approvals ───────────────────────────────────────────────

// Suspended run state lives in a jsonb column. A workflow that has scraped a
// few hundred rows can build a context far larger than is sane to park there,
// and a half-written state is worse than no gate at all — so oversized runs
// fail closed (see the approval branch in the main loop) rather than truncate.
const MAX_RESUME_STATE_BYTES = parseInt(process.env.MAX_RESUME_STATE_BYTES) || 256_000;

/**
 * An approval node is either an explicit `approval` action, or an `escalate`
 * node the user has ticked "require approval" on.
 *
 * The second form matters: 24 built-in templates already ship plain `escalate`
 * nodes as fire-and-forget notifications ("Escalate to Human", "Notify HR").
 * Making bare `escalate` block would silently freeze all of them mid-run, so
 * blocking is strictly opt-in via config.requiresApproval.
 */
function isApprovalNode(node) {
  if (node.type !== 'action') return false;
  const at = node.actionType || node.config?.actionType;
  return at === 'approval' || (at === 'escalate' && node.config?.requiresApproval === true);
}

/**
 * Strip engine internals before parking a context.
 *
 * `__uid`, `__instanceId`, `__memory`, `__company` and `__depth` are all
 * re-derived fresh at resume time — __memory and __company especially, since
 * they may have changed while the approval sat pending. Credentials are never
 * in the context to begin with and are re-fetched on resume, so nothing
 * secret is written to the approvals row.
 */
function serializeContext(context) {
  const out = {};
  for (const [k, v] of Object.entries(context)) {
    if (k.startsWith('__')) continue;
    if (k === 'triggerPayload' && v && typeof v === 'object') {
      out[k] = Object.fromEntries(Object.entries(v).filter(([tk]) => !tk.startsWith('__')));
      continue;
    }
    out[k] = v;
  }
  return out;
}

function interpolateApprovalMessage(node, context) {
  const raw = node.config?.escalateMessage || node.config?.approvalMessage || '';
  if (!raw) return `"${node.label}" is waiting on your approval before this run continues.`;
  // Same {{nodeId.field}} shape the rest of the engine uses for templating.
  return raw.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, path) => {
    const val = path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), context);
    return val == null ? m : String(val);
  }).slice(0, 2000);
}

/**
 * Execute a full workflow for a given agent instance.
 *
 * @param {object} agentInstance - from Firestore/store (has .workflow, .uid, .instanceId)
 * @param {object} triggerPayload - data from the triggering event (e.g. Twilio call data)
 * @param {object} [credentialsOverride] - pass pre-fetched credentials to avoid double-fetching
 * @param {object} [resumeState] - parked state from an approved/rejected approval;
 *        { executionId, startedAt, context, activeBranch, stepLogs, decisions }
 * @returns {object} execution result — or { awaitingApproval: true, approvalId }
 *          if the run suspended at an approval gate
 */
export async function runAgentWorkflow(agentInstance, triggerPayload = {}, credentialsOverride = null, resumeState = null) {
  const { instanceId, uid, workflow } = agentInstance;
  const executionId = resumeState?.executionId || `exec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // A resumed run keeps its original start time so the recorded duration is
  // wall-clock-from-trigger. The *timeout* deadline is recomputed from now
  // (below) — an approval that sat pending for two days must not make the
  // resumed pass instantly time out.
  const startedAt = resumeState?.startedAt || Date.now();
  const decisions = resumeState?.decisions || {};
  // Noctus 2 app agents (engine/appRunner.js) run through this same engine but
  // are not rows in user_agents: they keep their own records (app outputs), so
  // the per-instance bookkeeping below is skipped for them. `appRun.freeRun`
  // means the app layer already checked the user's free monthly allowance.
  const appRun = agentInstance.appRun || null;

  // Hard stop: no execution without a payment method on file, regardless of
  // how this run was triggered (manual, cron, webhook, chat) or whether the
  // agent's status was already 'active' before this gate existed. Activation
  // is gated too (see agents.js), but this is the single choke point every
  // execution path funnels through, so it's the one that can't be bypassed.
  // (dev-user-123 is the local DEV_AUTH_BYPASS test user — it never has a
  // real Stripe subscription row, so it's exempt like it is everywhere else.)
  if (uid !== 'dev-user-123' && !appRun?.freeRun) {
    const sub = await getSubscription(uid).catch(() => null);
    if (!sub?.hasPaymentMethod) {
      return {
        executionId, success: false,
        error: 'Add a payment method before running agents.',
        requiresPayment: true,
        duration: 0, steps: [],
      };
    }
  }

  // A sub-agent call (agent-type node) recurses back into this same function
  // for the *same* uid. It's part of one logical user-initiated run, not a
  // fresh concurrent one, so only the top-level call takes a concurrency slot
  // — otherwise a single workflow chaining a few sub-agents would exhaust
  // MAX_CONCURRENT_PER_USER against itself.
  const isSubAgentCall = (triggerPayload.__depth || 0) > 0;
  if (!isSubAgentCall && !acquireRun(uid)) {
    return {
      executionId, success: false,
      error: 'Too many concurrent agent executions. Please wait for an active run to finish.',
      duration: 0, steps: [],
    };
  }

  // Seeded from the parked state on resume so already-executed nodes keep their
  // original step entries instead of being re-run.
  //
  // The 'pending' entry the approval node wrote when it suspended is dropped:
  // that node has NOT run yet, and leaving it in completedIds would make the
  // resumed pass skip straight over the gate — which on a rejection would run
  // the very action the user just declined.
  const stepLogs = (resumeState?.stepLogs || []).filter(s => s.status !== 'pending');
  const completedIds = new Set(stepLogs.map(s => s.nodeId));

  // Record the run as in-flight before the first node fires. Sub-agent calls
  // are part of their parent's run, not separate rows. Best-effort: a failure
  // to write the "running" marker must not stop the work from happening.
  if (!isSubAgentCall && !appRun) {
    await startExecution(instanceId, executionId, uid).catch(err =>
      console.error(`[executor] could not mark ${executionId} running:`, err.message));
  }

  try {
    // Load credentials
    const credentials = credentialsOverride || await getAllCredentials(uid);

    // Inject memories into context so AI nodes can reference past state
    const memories = await listMemory(instanceId).catch(() => []);
    // An app's uploads are shared by every agent in it. The app layer loads
    // them (engine/appRunner.js) and hands them over with the agent.
    if (Array.isArray(agentInstance.sharedMemory)) memories.push(...agentInstance.sharedMemory);
    const memoryMap = Object.fromEntries(memories.map(m => [m.key, m.value]));

    // Load company profile — injected as __company so AI nodes personalise responses
    const company = await getCompany(uid).catch(() => null);

    const { nodes = [], edges = [] } = workflow;
    if (!nodes.length) throw new Error('Workflow has no nodes.');

    // Reject workflows with floating (unconnected) nodes before burning any credits
    validateConnectivity(nodes, edges);

    // Build adjacency: nodeId -> [outgoing edges]
    const adjacency = buildAdjacency(nodes, edges);

    // Topological sort — determines execution order
    const order = topologicalSort(nodes, edges);

    // Initial context — __uid, __instanceId, __memory, __company available to all nodes
    const depth = triggerPayload.__depth || 0;
    // On resume the parked per-node outputs come back, but every `__` internal
    // is rebuilt from scratch here — memory and the company profile are re-read
    // above, so a run resumed hours later sees current data, not a snapshot.
    const context = {
      ...(resumeState?.context || {}),
      triggerPayload: resumeState?.context?.triggerPayload || triggerPayload,
      __uid: uid, __instanceId: instanceId, __memory: memoryMap, __company: company, __depth: depth,
    };

    // Track which branch we're on (for condition nodes). isNodeReachable()
    // derives reachability purely from this map, so restoring it is enough to
    // put a resumed pass back on exactly the branch the first pass chose.
    const activeBranch = new Map(resumeState?.activeBranch || []); // nodeId -> chosen edge label

    // Measured from now, not from startedAt — see the startedAt comment above.
    const deadline = Date.now() + EXECUTION_TIMEOUT_MS;

    // Set when an approval comes back rejected: the remaining nodes are the
    // work the user declined, so they are skipped rather than executed.
    let rejectedAt = null;

    // Nodes downstream of a 'loop' node are executed once per item *inside*
    // that loop's own handling below, not again here on the outer pass.
    const loopHandledIds = new Set();

    for (const node of order) {
      // Already executed on the pass before the approval — its output is back
      // in `context` and its entry is already in stepLogs.
      if (completedIds.has(node.id)) continue;

      if (rejectedAt) {
        stepLogs.push({ nodeId: node.id, label: node.label, status: 'skipped', reason: 'approval rejected' });
        continue;
      }

      // Hard deadline — stop launching new steps after timeout
      if (Date.now() > deadline) {
        stepLogs.push({ nodeId: node.id, label: node.label, status: 'skipped', reason: 'execution timed out' });
        continue;
      }
      if (loopHandledIds.has(node.id)) continue; // logged from inside the loop's own step already

      // Skip nodes not reachable from the trigger on the active branch
      if (!isNodeReachable(node.id, nodes, edges, activeBranch)) {
        stepLogs.push({ nodeId: node.id, label: node.label, status: 'skipped', reason: 'branch not taken' });
        continue;
      }

      const stepStart = Date.now();

      // A 'loop' node re-runs everything downstream of it once per item in the
      // resolved collection (e.g. once per new Google Sheets row, once per
      // uploaded contact) — not just a single pass that exposes the first item.
      if (node.type === 'loop') {
        try {
          const { items, cap } = resolveLoopItems(node, context);
          const bodyIds = computeLoopBody(node.id, adjacency);
          bodyIds.forEach(id => loopHandledIds.add(id));
          const bodyNodes = order.filter(n => bodyIds.has(n.id));

          let succeeded = 0, failed = 0;
          const iterations = [];
          for (const item of items.slice(0, cap)) {
            if (Date.now() > deadline) break;
            const iterContext = { ...context, current: item, triggerPayload: { ...context.triggerPayload, ...(item && typeof item === 'object' ? item : {}) } };
            const iterActiveBranch = new Map(activeBranch);
            const iterSteps = [];
            let iterOk = true;
            for (const bodyNode of bodyNodes) {
              if (!isNodeReachable(bodyNode.id, nodes, edges, iterActiveBranch)) {
                iterSteps.push({ nodeId: bodyNode.id, label: bodyNode.label, status: 'skipped', reason: 'branch not taken' });
                continue;
              }
              // A loop body runs once per item with its own nested context.
              // There is no per-item resume point to park, so an approval
              // inside a loop can't suspend — it fails closed for that item
              // rather than silently letting the gated action through.
              if (isApprovalNode(bodyNode)) {
                iterSteps.push({
                  nodeId: bodyNode.id, label: bodyNode.label, type: bodyNode.type, status: 'error',
                  error: 'Approval gates cannot run inside a loop. Move the approval before or after the loop.',
                });
                iterOk = false;
                continue;
              }
              try {
                const out = await executeNode(bodyNode, iterContext, credentials, iterActiveBranch);
                iterContext[bodyNode.id] = out;
                iterSteps.push({ nodeId: bodyNode.id, label: bodyNode.label, type: bodyNode.type, status: 'success', output: sanitizeOutput(out) });
              } catch (err) {
                iterSteps.push({ nodeId: bodyNode.id, label: bodyNode.label, type: bodyNode.type, status: 'error', error: err.message });
                iterOk = false;
              }
            }
            iterOk ? succeeded++ : failed++;
            // Cap logged iteration detail so a 200-row sheet doesn't bloat the execution log —
            // the loop still actually runs every item above, this only limits what's recorded.
            if (iterations.length < 25) iterations.push({ item: sanitizeOutput(item), steps: iterSteps, success: iterOk });
          }

          const output = { items: items.slice(0, cap), count: cap, succeeded, failed, iterations };
          context[node.id] = output;
          stepLogs.push({ nodeId: node.id, label: node.label, type: 'loop', status: 'success', duration: Date.now() - stepStart, output: sanitizeOutput(output) });
        } catch (err) {
          stepLogs.push({ nodeId: node.id, label: node.label, type: 'loop', status: 'error', error: err.message, duration: Date.now() - stepStart });
        }
        continue;
      }

      // ── Approval gate ────────────────────────────────────────────────────
      // Either resume past a decision already made, or suspend the whole run
      // here and hand it to the user.
      if (isApprovalNode(node)) {
        const decision = decisions[node.id];

        if (!decision) {
          // A sub-agent runs inside its parent's call stack; there is no row to
          // park its state against and no way to hand the parent back a
          // half-finished result. Fail closed — the gated action must not run.
          if (depth > 0) {
            stepLogs.push({
              nodeId: node.id, label: node.label, type: node.type, status: 'error',
              error: 'Approval gates are not supported inside a sub-agent call. Move the approval into the top-level workflow.',
              duration: Date.now() - stepStart,
            });
            rejectedAt = node.id;
            continue;
          }

          const parked = {
            executionId, startedAt,
            context: serializeContext(context),
            activeBranch: [...activeBranch.entries()],
            stepLogs,
          };
          const size = Buffer.byteLength(JSON.stringify(parked));
          if (size > MAX_RESUME_STATE_BYTES) {
            // Fail closed. Proceeding would run the very action the user asked
            // to review, and truncating the context would resume the run
            // against data it no longer has.
            stepLogs.push({
              nodeId: node.id, label: node.label, type: node.type, status: 'error',
              error: `Cannot pause for approval: run state is ${Math.round(size / 1024)}KB, over the ${Math.round(MAX_RESUME_STATE_BYTES / 1024)}KB limit. Reduce the data flowing into this node.`,
              duration: Date.now() - stepStart,
            });
            rejectedAt = node.id;
            continue;
          }

          const approval = await createApproval({
            id: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            uid, instanceId, executionId,
            nodeId: node.id,
            nodeLabel: node.label,
            title: node.config?.approvalTitle || node.label || 'Approval required',
            message: interpolateApprovalMessage(node, context),
            priority: node.config?.escalatePriority || 'high',
            resumeState: parked,
          });

          stepLogs.push({
            nodeId: node.id, label: node.label, type: node.type, status: 'pending',
            reason: 'awaiting approval', approvalId: approval.id,
            duration: Date.now() - stepStart,
          });

          const suspended = {
            executionId,
            success: null,
            awaitingApproval: true,
            approvalId: approval.id,
            status: 'awaiting_approval',
            duration: Date.now() - startedAt,
            stepsTotal: order.length,
            stepsSucceeded: stepLogs.filter(s => s.status === 'success').length,
            stepsFailed: stepLogs.filter(s => s.status === 'error').length,
            stepsSkipped: stepLogs.filter(s => s.status === 'skipped').length,
            hasErrors: stepLogs.some(s => s.status === 'error'),
            steps: stepLogs,
          };
          // Flips the row from 'running' to 'awaiting_approval'. No usage is
          // logged and no KPI counter moves — the run hasn't finished, and
          // billing it now would double-bill it when it resumes.
          if (!appRun) await logExecution(instanceId, suspended, uid);
          return suspended;
        }

        // Resuming past a decision.
        const approved = decision === 'approved';
        context[node.id] = { approved, decision, decidedNote: resumeState?.note || null };
        stepLogs.push({
          nodeId: node.id, label: node.label, type: node.type,
          status: approved ? 'success' : 'error',
          error: approved ? undefined : 'Rejected by user',
          output: { approved, decision },
          duration: Date.now() - stepStart,
        });
        if (!approved) rejectedAt = node.id;
        continue;
      }

      try {
        const output = await executeNode(node, context, credentials, activeBranch);
        context[node.id] = output;
        stepLogs.push({
          nodeId: node.id,
          label: node.label,
          type: node.type,
          status: 'success',
          duration: Date.now() - stepStart,
          output: sanitizeOutput(output),
        });
      } catch (err) {
        stepLogs.push({
          nodeId: node.id,
          label: node.label,
          type: node.type,
          status: 'error',
          error: err.message,
          duration: Date.now() - stepStart,
        });
        // Continue execution unless it's the trigger — a failed action shouldn't halt the chain
        if (node.type === 'trigger') throw err;
      }
    }

    const duration = Date.now() - startedAt;
    const hasErrors = stepLogs.some(s => s.status === 'error');
    // A rejected run is not a failure of the agent — the user deliberately
    // stopped it — but it did not do what it set out to do, so it is not a
    // success either. It gets its own status and does not count as success.
    const success = !rejectedAt
      && !stepLogs.every(s => s.status === 'error')
      && stepLogs.some(s => s.status === 'success');

    const result = {
      executionId,
      success,
      status: rejectedAt ? 'rejected' : success ? 'success' : 'failed',
      rejected: !!rejectedAt,
      duration,
      stepsTotal: order.length,
      stepsSucceeded: stepLogs.filter(s => s.status === 'success').length,
      stepsFailed: stepLogs.filter(s => s.status === 'error').length,
      stepsSkipped: stepLogs.filter(s => s.status === 'skipped').length,
      hasErrors,
      steps: stepLogs,
    };

    // App runs are recorded by the app layer as outputs; nothing below applies.
    if (appRun) return result;

    // Persist execution log (pass uid so dev users route to fileStore)
    await logExecution(instanceId, result, uid);

    // Track per-execution usage cost
    const template = BUILTIN_AGENTS_BY_ID.get(agentInstance.agentId);
    const pricePerRun = template?.price ?? 0;
    await logUsage({
      uid,
      instanceId,
      agentId:    agentInstance.agentId,
      agentTitle: agentInstance.title || template?.title || agentInstance.agentId,
      pricePerRun,
      success,
    }).catch(err => console.error(`[executor] logUsage failed for ${instanceId} — this run won't be billed:`, err.message));

    // Update agent KPI counters
    const kpi = agentInstance.kpiData || { executions: 0, successRate: 0, revenue: 0 };
    await updateAgentInstance(instanceId, {
      kpiData: {
        ...kpi,
        executions:  (kpi.executions || 0) + 1,
        successRate: success
          ? Math.min(100, (kpi.successRate || 95) + 0.1)
          : Math.max(0, (kpi.successRate || 95) - 2),
      },
      lastRunAt: new Date().toISOString(),
    });

    return result;
  } catch (err) {
    const result = {
      executionId,
      success: false,
      status: 'failed',
      duration: Date.now() - startedAt,
      error: err.message,
      steps: stepLogs,
    };
    if (!appRun) await logExecution(instanceId, result, uid).catch(() => {});
    return result;
  } finally {
    if (!isSubAgentCall) releaseRun(uid);
  }
}

/**
 * Resume a run that suspended at an approval gate.
 *
 * The decision is recorded first and atomically — decideApproval() only moves
 * a row that is still 'pending', so two clicks racing each other produce one
 * winner and the workflow's remaining actions happen exactly once.
 *
 * @param {string} approvalId
 * @param {string} uid
 * @param {'approved'|'rejected'} decision
 * @param {string} [note]
 * @returns {object} the completed execution result
 */
export async function resumeAgentWorkflow(approvalId, uid, decision, note) {
  const { getApproval } = await import('../data/approvals.js');
  const pending = await getApproval(approvalId, uid);
  if (!pending || pending.uid !== uid) return { error: 'Approval not found', notFound: true };
  if (pending.status === 'expired') return { error: 'This approval expired before it was answered.', expired: true };
  if (pending.status !== 'pending') return { error: `Already ${pending.status}.`, alreadyDecided: true };

  const decided = await decideApproval(approvalId, uid, decision, note);
  if (!decided) return { error: 'This approval was already answered.', alreadyDecided: true };

  // App agents park approvals under an "app:<instance>:<agent>" id; the app
  // layer rebuilds the runnable agent and records the resumed result.
  const isApp = String(pending.instanceId || '').startsWith('app:');
  const appRunner = isApp ? await import('./appRunner.js') : null;
  const agent = isApp
    ? await appRunner.resolveAppAgent(pending.instanceId, uid)
    : await getAgentInstance(pending.instanceId);
  if (!agent || agent.uid !== uid) return { error: 'Agent not found', notFound: true };

  const parked = pending.resumeState || {};
  const result = await runAgentWorkflow(agent, parked.context?.triggerPayload || {}, null, {
    executionId: parked.executionId || pending.executionId,
    startedAt:   parked.startedAt,
    context:     parked.context,
    activeBranch: parked.activeBranch,
    stepLogs:    parked.stepLogs,
    decisions:   { [pending.nodeId]: decision },
    note,
  });

  // The parked state has been consumed; it is the largest column in the table
  // and keeping a stale copy of the run's data around serves nothing.
  await clearResumeState(approvalId, uid).catch(() => {});
  if (isApp) await appRunner.recordResumedRun(pending.instanceId, uid, result).catch(err =>
    console.error('[executor] could not record resumed app run:', err.message));
  return result;
}

// ---- ACTION DISPATCHER ----
// Dispatches on node.actionType. For imported nodes without actionType,
// inferActionType() falls back to label keywords and logs a warning.

async function dispatchAction(node, context, credentials) {
  // Check top-level first (set by agent templates), then config (set via NodeEditor), then infer
  const type = node.actionType ?? node.config?.actionType ?? inferActionType(node.label);
  if (!node.actionType && !node.config?.actionType) {
    console.warn(`[executor] Action node "${node.label}" missing actionType — inferred "${type}". Set actionType on the node to remove this warning.`);
  }

  switch (type) {
    case 'sms':           return runSmsNode(node, context, credentials);
    case 'email':         return runEmailNode(node, context, credentials);
    case 'calendar':      return runCalendarNode(node, context, credentials);
    case 'sheets':        return runSheetsNode(node, context, credentials);
    case 'slack':         return runSlackNode(node, context, credentials);
    case 'scrape':        return runScrapeNode(node, context, credentials);
    case 'crm':           return runCrmNode(node, context, credentials);
    case 'shopify':       return runShopifyNode(node, context, credentials);
    case 'wait':          return runWaitNode(node);
    case 'save_contact':  return runSaveContactNode(node, context);
    // Memory
    case 'memory_write':  return runMemoryWriteNode(node, context);
    case 'memory_read':   return runMemoryReadNode(node, context);
    // App agents: the files it reads in full arrive with the run (agentMemory),
    // and the steps after the AI (sending, updating rows) are done by the app
    // runner when the result lands. These nodes show those steps in the graph.
    case 'read_files':    return { files: node.config?.files || [], note: 'Read in full with the run' };
    case 'app_step':      return { note: node.label, handledBy: 'app' };
    // Web / MCP
    case 'web_search':    return runWebSearchNode(node, context);
    case 'web_fetch':     return runWebFetchNode(node, context);
    case 'rss_fetch':     return runRssFetchNode(node, context, credentials);
    case 'mcp':           return runMcpActionNode(node, context);
    // Sub-agent call (multi-agent orchestration)
    case 'agent':         return runSubAgentNode(node, context, credentials);
    case 'escalate':
      return { escalated: true, message: 'Ticket escalated to human agent', triggeredAt: new Date().toISOString() };

    // Billed to the user's own Higgsfield credits, not to Noctus.
    case 'generate_media':
      return runGenerateMediaNode(node, context, credentials);

    // An 'approval' node is intercepted by the approval gate in the main loop
    // and never reaches the dispatcher. Landing here means it was placed
    // somewhere the gate can't suspend (inside a loop, or a sub-agent) and the
    // guards there already logged the reason — so fail rather than no-op,
    // which would let an unreviewed action through.
    case 'approval':
      throw new Error('Approval node reached the dispatcher — it cannot be gated in this position.');
    case 'social_post':
      return { posted: false, message: `Posting to ${node.label} requires platform OAuth setup`, nodeLabel: node.label };
    case 'assign':
      return { executed: true, action: node.label, note: 'Manual setup may be required for this integration' };
    case 'accounting':
      return { executed: false, note: `Connect QuickBooks or Xero in Settings → Integrations to enable "${node.label}"`, nodeLabel: node.label };
    case 'phone':
      return runSmsNode(node, context, credentials);
    case 'voice_call':    return runVoiceCallNode(node, context, credentials);
    case 'hubspot_deal':  return runHubspotDealNode(node, context, credentials);
    case 'create_invoice':return runCreateInvoiceNode(node, context, credentials);
    case 'tag_contact':   return runTagContactNode(node, context, credentials);
    case 'send_report':   return runSendReportNode(node, context, credentials);
    case 'generic':
    default:
      return { executed: true, nodeLabel: node.label, actionType: type };
  }
}

// Sub-agent call — runs another installed agent's full workflow synchronously
// node.config.agentInstanceId: the instanceId of the agent to call
// node.config.inputMapping: optional object mapping context vars to trigger payload keys
async function runSubAgentNode(node, context, credentials) {
  // Prevent runaway recursion
  const depth = (context.__depth || 0) + 1;
  if (depth > MAX_SUB_AGENT_DEPTH) return { error: `Max sub-agent nesting depth (${MAX_SUB_AGENT_DEPTH}) exceeded` };

  const targetId = node.config?.agentInstanceId || node.config?.agentId;
  if (!targetId) return { skipped: true, reason: 'agent node: set config.agentInstanceId to the target agent\'s instance ID' };

  const targetAgent = await getAgentInstance(targetId);
  if (!targetAgent) return { error: `Sub-agent ${targetId} not found` };
  if (targetAgent.uid !== context.__uid) return { error: 'Cannot call agent belonging to a different user' };

  // Build sub-trigger from current context using optional mapping
  const mapping = node.config?.inputMapping || {};
  const triggerPayload = { ...context.triggerPayload };
  for (const [targetKey, sourceKey] of Object.entries(mapping)) {
    const parts = sourceKey.split('.');
    let val = context;
    for (const p of parts) val = val?.[p];
    if (val !== undefined) triggerPayload[targetKey] = val;
  }
  // Also inject the latest AI text output as `parentOutput`
  for (const k of Object.keys(context)) {
    if (context[k]?.text) { triggerPayload.parentOutput = context[k].text; break; }
  }
  triggerPayload.__depth = depth;

  const result = await runAgentWorkflow(targetAgent, triggerPayload, credentials);
  return {
    subAgentId: targetId,
    subAgentTitle: targetAgent.title,
    success: result.success,
    output: result.steps?.filter(s => s.status === 'success').map(s => s.output) || [],
    duration: result.duration,
  };
}

async function runSaveContactNode(node, context) {
  const trigger = context.triggerPayload || {};
  // Pull contact fields from the trigger payload — common field names across all agent types
  const fields = {
    name:    node.config?.name    || trigger.name    || trigger.callerName   || trigger.customerName || null,
    email:   node.config?.email   || trigger.email   || trigger.to           || null,
    phone:   node.config?.phone   || trigger.phone   || trigger.callerNumber || null,
    company: node.config?.company || trigger.company || trigger.businessName  || null,
    notes:   node.config?.notes   || trigger.subject || trigger.message      || null,
    source:  'agent',
  };
  const uid = context.__uid;
  if (!uid) return { saved: false, reason: 'No user context' };
  const contact = await saveContact(uid, fields);
  return { saved: true, contactId: contact.id, name: fields.name, email: fields.email };
}

// Label-keyword inference — used only for imported nodes that predate explicit actionType.
function inferActionType(label) {
  const l = label.toLowerCase();
  if (l.includes('sms') || l.includes('text message') || l.includes('whatsapp')) return 'sms';
  if (l.includes('email') || l.includes('mail') || l.includes('newsletter') || l.includes('reminder')) return 'email';
  if (l.includes('calendar') || l.includes('appointment') || l.includes('book')) return 'calendar';
  if (l.includes('sheet') || l.includes('log') || l.includes('spreadsheet') || l.includes('airtable')) return 'sheets';
  if (l.includes('slack') || l.includes('alert') || l.includes('notify')) return 'slack';
  if (l.includes('scrape') || l.includes('competitor') || l.includes('monitor web')) return 'scrape';
  if (l.includes('wait') || l.includes('delay')) return 'wait';
  if (l.includes('crm') || l.includes('hubspot') || l.includes('salesforce') || l.includes('contact')) return 'crm';
  if (l.includes('shopify') || l.includes('inventory') || l.includes('stock') || l.includes('reorder')) return 'shopify';
  if (l.includes('escalate') || l.includes('human')) return 'escalate';
  if (l.includes('twitter') || l.includes('instagram') || l.includes('linkedin')) return 'social_post';
  if (l.includes('assign') || l.includes('task') || l.includes('create account') || l.includes('create slack')) return 'assign';
  if (l.includes('memory write') || l.includes('save to memory') || l.includes('store') || l.includes('remember')) return 'memory_write';
  if (l.includes('memory read') || l.includes('recall') || l.includes('load') || l.includes('retrieve')) return 'memory_read';
  if (l.includes('web search') || l.includes('search web') || l.includes('search the web') || l.includes('google')) return 'web_search';
  if (l.includes('fetch') || l.includes('web fetch') || l.includes('scrape url') || l.includes('read url')) return 'web_fetch';
  if (l.includes('rss') || l.includes('feed') || l.includes('news feed')) return 'rss_fetch';
  if (l.includes('mcp') || l.includes('tool:') || l.includes('call tool')) return 'mcp';
  if (l.includes('sub-agent') || l.includes('call agent') || l.includes('delegate')) return 'agent';
  if (l.includes('quickbooks') || l.includes('xero') || l.includes('accounting') || l.includes('categorize expense') || l.includes('cash flow')) return 'accounting';
  if (l.includes('phone call') || l.includes('voice call') || l.includes('dial')) return 'phone';
  return 'generic';
}

// ---- GRAPH UTILITIES ----

function validateConnectivity(nodes, edges) {
  const trigger = nodes.find(n => n.type === 'trigger');
  if (!trigger) throw new Error('Workflow has no trigger node. Add a trigger to define when this agent runs.');

  // Every trigger starts the graph (an app agent has one per automation: a weekly
  // review and a weekday brief), and a trigger left unwired is harmless, not an error.
  const triggers = nodes.filter(n => n.type === 'trigger').map(n => n.id);
  const disconnected = findDisconnectedNodes(nodes, edges, triggers).filter(n => n.type !== 'trigger');
  if (disconnected.length) {
    const names = disconnected.map(n => `"${n.label}"`).join(', ');
    throw new Error(
      `${disconnected.length} node${disconnected.length > 1 ? 's are' : ' is'} not connected to the workflow: ${names}. Wire up all nodes before running.`
    );
  }
}

// Dispatches a single node by type — shared by the main execution pass and by
// a loop node's per-item iteration (see 'loop' handling in runAgentWorkflow).
// A nested loop (a 'loop' node found inside another loop's body) is not itself
// re-iterated here — it just reports its collection info, same as this engine's
// original single-pass behavior — real per-item repetition only happens for a
// loop encountered on the outer pass, which is the only case that matters in
// practice today (nobody nests loops yet, and this keeps recursion bounded).
async function executeNode(node, context, credentials, activeBranch) {
  if (node.type === 'trigger') {
    return { ...context.triggerPayload };
  } else if (node.type === 'ai') {
    const aiNode = { ...node, promptType: node.promptType ?? node.config?.promptType };
    let output = await runAiNode(aiNode, context, credentials);
    const structured = extractJsonFields(output.text);
    if (structured) output = { ...output, ...structured };
    return output;
  } else if (node.type === 'condition') {
    const condNode = { ...node, conditionType: node.conditionType ?? node.config?.conditionType };
    const chosen = await evaluateCondition(condNode, context);
    activeBranch.set(condNode.id, chosen);
    return { chosen };
  } else if (node.type === 'action') {
    return dispatchAction(node, context, credentials);
  } else if (node.type === 'loop') {
    const { items, cap } = resolveLoopItems(node, context);
    return { items: items.slice(0, cap), count: cap, current: items[0] ?? null, loopActive: cap > 0 };
  }
  return { skipped: true, reason: `Unknown node type: ${node.type}` };
}

// Resolves the collection a 'loop' node iterates over — either the array at
// config.over (checked on context directly, then on the trigger payload), or
// (if unset / not found) the first array-valued field anywhere in the current
// context, so a loop dropped right after a Sheets/list trigger works with zero
// configuration.
function resolveLoopItems(node, context) {
  const overKey = node.config?.over;
  let items = [];
  if (overKey) {
    const src = context[overKey] ?? context.triggerPayload?.[overKey];
    if (Array.isArray(src)) items = src;
    else if (src && typeof src === 'object') {
      const found = Object.values(src).find(v => Array.isArray(v));
      if (found) items = found;
    }
  }
  if (!items.length) {
    for (const key of Object.keys(context)) {
      if (key === 'triggerPayload' || key.startsWith('__')) continue;
      const v = context[key];
      if (Array.isArray(v)) { items = v; break; }
      if (v && typeof v === 'object') {
        const found = Object.values(v).find(x => Array.isArray(x) && x.length);
        if (found) { items = found; break; }
      }
    }
  }
  const cap = Math.min(items.length, node.config?.maxIterations ?? 20);
  return { items, cap };
}

// All nodes transitively downstream of a 'loop' node — these form its "body"
// and get executed once per item instead of once on the outer pass.
function computeLoopBody(loopNodeId, adjacency) {
  const body = new Set();
  const queue = [loopNodeId];
  while (queue.length) {
    const id = queue.shift();
    for (const edge of (adjacency.get(id) || [])) {
      if (!body.has(edge.to)) { body.add(edge.to); queue.push(edge.to); }
    }
  }
  return body;
}

function buildAdjacency(nodes, edges) {
  const adj = new Map();
  for (const node of nodes) adj.set(node.id, []);
  for (const edge of edges) {
    if (adj.has(edge.from)) adj.get(edge.from).push(edge);
  }
  return adj;
}

function topologicalSort(nodes, edges) {
  // O(V+E) Kahn's algorithm using adjacency list
  const nodeById  = new Map(nodes.map(n => [n.id, n]));
  const adj       = new Map(nodes.map(n => [n.id, []])); // id → [outgoing ids]
  const inDegree  = new Map(nodes.map(n => [n.id, 0]));

  for (const edge of edges) {
    if (adj.has(edge.from)) adj.get(edge.from).push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) || 0) + 1);
  }

  const queue  = nodes.filter(n => (inDegree.get(n.id) || 0) === 0);
  const sorted = [];
  const seen   = new Set();

  while (queue.length) {
    const node = queue.shift();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    sorted.push(node);
    for (const toId of (adj.get(node.id) || [])) {
      const deg = (inDegree.get(toId) || 0) - 1;
      inDegree.set(toId, deg);
      if (deg === 0 && nodeById.has(toId) && !seen.has(toId)) {
        queue.push(nodeById.get(toId));
      }
    }
  }

  // Disconnected nodes — append in original order
  for (const node of nodes) {
    if (!seen.has(node.id)) sorted.push(node);
  }

  return sorted;
}

function isNodeReachable(nodeId, nodes, edges, activeBranch) {
  const incoming = edges.filter(e => e.to === nodeId);
  if (!incoming.length) return true; // root node — always reachable

  // OR logic: reachable if ANY incoming path is active.
  // This correctly handles merge nodes (multiple paths converging on one node).
  return incoming.some(edge => {
    const parentId = edge.from;
    const parentNode = nodes.find(n => n.id === parentId);
    if (!parentNode) return false;

    // If the parent is a condition, this edge must be the chosen branch
    if (parentNode.type === 'condition') {
      const chosen = activeBranch.get(parentId);
      if (chosen !== undefined && chosen !== null && edge.label && edge.label !== chosen) {
        return false; // wrong branch
      }
    }

    return isNodeReachable(parentId, nodes, edges, activeBranch);
  });
}

// Many AI prompt types (qualify_lead, analyze_sentiment, classify_intent, etc.)
// instruct the model to reply with a JSON verdict — e.g. {"qualified": true}.
// runAiNode only ever returns { text, model, nodeLabel }, so without this,
// those fields never land on the node's output object, condition nodes checking
// for them always fall through to `null`, and (per isNodeReachable above) a
// `null` chosen branch means BOTH outgoing paths are treated as reachable —
// silently running every branch instead of the one the AI actually chose.
function extractJsonFields(text) {
  if (typeof text !== 'string') return null;
  let cleaned = text.trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) cleaned = fenced[1].trim();
  if (!cleaned.startsWith('{')) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return null;
    cleaned = cleaned.slice(start, end + 1);
  }
  try {
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    // BE-10 hardening: rebuild a brand-new plain object from the parsed JSON,
    // dropping prototype-pollution / object-injection keys and any value that
    // is not a scalar. This prevents an AI JSON verdict from injecting
    // '__proto__', 'constructor' or 'prototype' (or nested object/array) fields
    // back into the execution context.
    const safe = {};
    for (const key of Object.keys(parsed)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const value = parsed[key];
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
      safe[key] = value;
    }

    return Object.keys(safe).length ? safe : null;
  } catch {
    return null;
  }
}

// Remove sensitive data from outputs before logging
function sanitizeOutput(output) {
  if (!output || typeof output !== 'object') return output;
  const clean = { ...output };
  delete clean.accessToken;
  delete clean.refreshToken;
  delete clean.apiKey;
  delete clean.password;
  return clean;
}
