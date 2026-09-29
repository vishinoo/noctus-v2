/**
 * Things an agent prepares and the user carries out in one click from the
 * output viewer: send an email to the person it's for, post to Slack, add
 * events to the calendar (appRunner.addToCalendar). The agent does the work;
 * the user stays the one who presses Send.
 *
 * Email goes out as the user: through the Gmail API when they connected
 * Google (OAuth tokens), or their own SMTP account when they set one up.
 */
import axios from 'axios';
import { getAllCredentials, storeCredential } from '../data/credentials.js';
import { runEmailNode, runSlackNode } from './integrations.js';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const notConnected = (msg) => Object.assign(new Error(msg), { status: 409, notConnected: true });

/** A fresh Google access token from the stored refresh token (it lasts an hour). */
async function googleToken(uid, cred) {
  if (!cred?.refreshToken) return cred?.accessToken || null;
  try {
    const res = await axios.post('https://oauth2.googleapis.com/token', {
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: cred.refreshToken,
      grant_type: 'refresh_token',
    });
    if (res.data.access_token) {
      await storeCredential(uid, 'email', { ...cred, accessToken: res.data.access_token });
      return res.data.access_token;
    }
  } catch { /* the stored token may still be inside its hour */ }
  return cred.accessToken || null;
}

// RFC 2047 so subjects with accents or emoji arrive intact.
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

/** Validate an email the user is about to send. Returns the cleaned message. */
export function cleanEmail(e = {}) {
  const split = (v) => String(v || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
  const to = split(e.to), cc = split(e.cc);
  if (!to.length) throw Object.assign(new Error('Add who it’s to.'), { status: 400 });
  const bad = [...to, ...cc].find(a => !EMAIL.test(a));
  if (bad) throw Object.assign(new Error(`“${bad}” isn’t an email address.`), { status: 400 });
  const body = String(e.body || '').trim();
  if (!body) throw Object.assign(new Error('The email is empty.'), { status: 400 });
  return { to: to.slice(0, 10), cc: cc.slice(0, 10), subject: String(e.subject || '').trim().slice(0, 250) || '(no subject)', body: body.slice(0, 20000) };
}

export async function sendEmailAs(uid, email) {
  const m = cleanEmail(email);
  const creds = await getAllCredentials(uid);
  const cred = creds.email;
  if (cred?.oauth || (cred?.accessToken && !cred?.pass)) {
    const token = await googleToken(uid, cred);
    if (!token) throw notConnected('Reconnect Google in Integrations to send email.');
    const raw = Buffer.from([
      `To: ${m.to.join(', ')}`,
      ...(m.cc.length ? [`Cc: ${m.cc.join(', ')}`] : []),
      `Subject: ${header(m.subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      m.body,
    ].join('\r\n')).toString('base64url');
    try {
      await axios.post('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { raw }, { headers: { Authorization: `Bearer ${token}` } });
    } catch (err) {
      const status = err.response?.status;
      if (status === 401 || status === 403) throw notConnected('Google needs permission to send email. Reconnect Google in Integrations.');
      throw Object.assign(new Error('Gmail didn’t accept the email. Try again in a moment.'), { status: 502 });
    }
    return { to: m.to, subject: m.subject, via: 'gmail' };
  }
  if (cred?.host && cred?.user && cred?.pass) {
    await runEmailNode({ label: 'Send email', config: { to: [...m.to, ...m.cc].join(', '), subject: m.subject, body: m.body } }, { triggerPayload: {} }, creds);
    return { to: m.to, subject: m.subject, via: 'smtp' };
  }
  throw notConnected('Connect Gmail in Integrations to send email from Noctus.');
}

export async function postToSlack(uid, { channel, text }) {
  const creds = await getAllCredentials(uid);
  if (!creds.slack?.botToken) throw notConnected('Connect Slack in Integrations to post from Noctus.');
  const t = String(text || '').trim();
  if (!t) throw Object.assign(new Error('The message is empty.'), { status: 400 });
  const ch = String(channel || '').trim();
  const r = await runSlackNode({ label: 'Post', config: { text: t.slice(0, 3900), ...(ch ? { channel: ch } : {}) } }, { triggerPayload: {} },
    ch ? { ...creds, slack: { ...creds.slack, defaultChannel: ch } } : creds);
  return { channel: r.channel || ch || creds.slack.defaultChannel || '#general' };
}
