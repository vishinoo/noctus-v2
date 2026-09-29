/**
 * Settings → Billing: your plan, your credits and how you spent them, what
 * things cost, the plans side by side, and buying more (Stripe Checkout).
 */
import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Icon } from '../lib/icons.jsx';
import { creditsApi, useCredits, fmtCredits } from '../lib/credits.js';

const ACTION_LABEL = { run: 'Agent runs', build: 'Building apps', indy: 'Indy', upload: 'Uploads', edit: 'AI edits', automation: 'Automations', other: 'Other' };
const MODEL_LABEL = { 'claude-haiku-4-5': 'Claude Haiku', 'claude-sonnet-5': 'Claude Sonnet', 'claude-opus-5-5': 'Claude Opus', 'claude-fable-5-1': 'Claude Fable' };
const limit = (n) => (n == null ? 'Unlimited' : n.toLocaleString());

export default function BillingPanel() {
  const { state, refresh } = useCredits();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(null);

  useEffect(() => { refresh(); }, [refresh]);
  // Back from Stripe: the webhook grants credits within a few seconds, so look again.
  useEffect(() => {
    const paid = params.get('paid'), topup = params.get('topup');
    if (!paid && !topup) return;
    toast.success(paid ? `Welcome to ${paid[0].toUpperCase()}${paid.slice(1)}. Your credits are on their way.` : 'Thanks! Your credits are on their way.');
    const t = setTimeout(refresh, 4000);
    params.delete('paid'); params.delete('topup'); setParams(params, { replace: true });
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function go(kind, fn) {
    setBusy(kind);
    try {
      const r = await fn();
      if (r.url) { window.location.href = r.url; return; }
      if (r.changed) { toast.success('Plan changed. The difference is billed now.'); await refresh(); }
    } catch (e) { toast.error(e.message); }
    finally { setBusy(null); }
  }

  if (!state) return <div className="empty">Loading…</div>;
  const { plan, balance, usage, estimates } = state;
  const monthly = plan.monthlyCredits;
  const pct = Math.max(0, Math.min(100, (balance.plan / monthly) * 100));
  const renews = new Date(state.renewsOn).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
  const actions = Object.entries(usage.byAction).sort((a, b) => b[1] - a[1]);
  const apps = Object.entries(usage.byApp).sort((a, b) => b[1] - a[1]).slice(0, 5);

  return (
    <div className="bill">
      <div className="bill-top">
        <div className="card bill-bal">
          <div className="bill-plan"><span className="tag nt">{plan.name}</span>{state.status === 'past_due' && <span className="tag rd">Payment failed</span>}</div>
          <div className="bill-n">{fmtCredits(balance.total)}<span>credits</span></div>
          <div className="bar" aria-label={`${Math.round(pct)}% of this month’s credits left`}><i style={{ width: `${pct}%` }} /></div>
          <div className="bill-sub">
            {fmtCredits(balance.plan)} of {monthly.toLocaleString()} monthly{balance.topup > 0 ? ` · ${fmtCredits(balance.topup)} topped up (never expire)` : ''}
          </div>
          <div className="bill-sub">{plan.id === 'free' ? `Free credits renew on ${renews} if you use Noctus that month.` : `Renews ${renews}. Unused credits carry over one month.`}</div>
          <div className="bill-acts">
            <button className="btn w sm" disabled={busy === 'topup'} onClick={() => go('topup', () => creditsApi.topup(1))}>
              <Icon name="plus" />Buy {state.topup.credits.toLocaleString()} credits · ${state.topup.price}
            </button>
            {state.hasSubscription && <button className="btn g sm" disabled={busy === 'portal'} onClick={() => go('portal', creditsApi.portal)}>Manage billing</button>}
          </div>
        </div>

        <div className="card bill-use">
          <div className="bill-h">This month <b>{fmtCredits(usage.total)} credits used</b></div>
          {actions.length ? (
            <div className="bill-rows">{actions.map(([k, v]) => (
              <div key={k}><span>{ACTION_LABEL[k] || k}</span><i style={{ width: `${Math.max(3, (v / Math.max(usage.total, 0.1)) * 100)}%` }} /><b>{fmtCredits(v)}</b></div>
            ))}</div>
          ) : <div className="empty" style={{ padding: 14 }}>Nothing used yet this month.</div>}
          {apps.length > 0 && <div className="bill-apps">Most used: {apps.map(([n, v]) => `${n} (${fmtCredits(v)})`).join(' · ')}</div>}
        </div>

        <div className="card bill-cost">
          <div className="bill-h">What things cost</div>
          <dl>
            <div><dt>Build an app</dt><dd>~{estimates.build}</dd></div>
            <div><dt>Agent run</dt><dd>~{estimates.run}</dd></div>
            <div><dt>Big run (many files)</dt><dd>~{estimates.heavyRun}</dd></div>
            <div><dt>Indy message</dt><dd>~{estimates.indy}</dd></div>
            {Object.entries(MODEL_LABEL).map(([m, l]) => estimates.models[m] != null && (
              <div key={m}><dt>Run on {l}</dt><dd>~{estimates.models[m]}{!state.allowedModels.includes(m) && <span className="lock"> · {m.includes('haiku') || m.includes('sonnet') ? 'Plus' : 'Pro'}</span>}</dd></div>
            ))}
          </dl>
          <p>Charged from what each action really uses. Failed runs are free.</p>
        </div>
      </div>

      <div className="bill-plans">
        {state.plans.map(p => {
          const current = p.id === plan.id;
          const up = p.price > plan.price;
          return (
            <div key={p.id} className={`card bill-card${current ? ' on' : ''}${p.id === 'plus' ? ' pop' : ''}`}>
              {p.id === 'plus' && <span className="bill-badge">Most popular</span>}
              <div className="bill-pn">{p.name}</div>
              <div className="bill-pp">${p.price}<span>/month</span></div>
              <div className="bill-pb">{p.blurb}</div>
              <ul>
                <li><Icon name="check" /><b>{p.credits.toLocaleString()} credits</b> a month{p.rollover ? ', unused carry over' : ''}</li>
                <li><Icon name="check" />{p.models}</li>
                <li><Icon name="check" />{limit(p.limits.apps)} apps · {limit(p.limits.automations)} automations</li>
                <li><Icon name="check" />{limit(p.limits.filesPerApp)} files per app</li>
                <li><Icon name="check" />Every widget, integration and publishing</li>
              </ul>
              {current ? <button className="btn g" disabled>Your plan</button>
                : p.id === 'free' ? <button className="btn g" disabled={!state.hasSubscription || busy === 'portal'} onClick={() => go('portal', creditsApi.portal)}>{state.hasSubscription ? 'Cancel in Manage billing' : '—'}</button>
                : <button className={`btn ${up ? 'acc' : 'g'}`} disabled={busy === p.id} onClick={() => go(p.id, () => creditsApi.subscribe(p.id))}>
                    {busy === p.id ? 'Opening…' : up ? `Upgrade to ${p.name}` : `Switch to ${p.name}`}
                  </button>}
            </div>
          );
        })}
      </div>
      <p className="dim bill-fine">Prices in USD. Top-ups are one-off and never expire. Change or cancel any time; paid credits stay until the end of the month you paid for.</p>
    </div>
  );
}
