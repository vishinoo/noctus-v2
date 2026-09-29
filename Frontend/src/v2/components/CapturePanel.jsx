/**
 * Settings → Integrations, below the connectable services: two compact rows.
 * What Noctus fills in by itself (no setup), and a per-app link that lets
 * Apple Health (via Health Auto Export), Apple Shortcuts or Zapier add rows.
 */
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { useV2 } from '../lib/v2store.js';

const AUTO = ['Stocks & crypto (Yahoo Finance)', 'Weather', 'Currency', 'Books', 'Link titles', 'P&L, pace, totals, days left'];

export default function CapturePanel() {
  const { myApps } = useV2();
  const [appId, setAppId] = useState('');
  const [info, setInfo] = useState(null);
  const [how, setHow] = useState(false);

  useEffect(() => { if (!appId && myApps[0]) setAppId(myApps[0].instanceId); }, [myApps, appId]);
  useEffect(() => {
    if (!appId) return;
    setInfo(null);
    api.get(`/apps/${appId}/capture`).then(r => setInfo(r.data)).catch(() => setInfo(null));
  }, [appId]);

  const copy = () => info && navigator.clipboard?.writeText(info.url).then(() => toast.success('Link copied'), () => toast.error('Couldn’t copy'));

  return (
    <div className="card cap">
      <div className="srow">
        <div className="grow">Auto-fill<div className="m">Filled in for you, no setup: {AUTO.join(' · ')}</div></div>
      </div>
      <div className="srow cap-send">
        <div className="grow">Send data in<div className="m">Apple Health, Apple Shortcuts or Zapier can add rows to an app through its private link.</div></div>
        {myApps.length ? <>
          <select className="field cap-sel" value={appId} onChange={e => setAppId(e.target.value)} aria-label="App">
            {myApps.map(a => <option key={a.instanceId} value={a.instanceId}>{a.name}</option>)}
          </select>
          <button className="btn w sm" onClick={copy} disabled={!info}><Icon name="copy" />Copy link</button>
          <button className="btn g sm" onClick={() => setHow(h => !h)} aria-expanded={how}>How to set up</button>
        </> : <span className="dim">Build an app first</span>}
      </div>
      {how && info && (
        <div className="cap-how">
          <p><b>Apple Health:</b> in the Health Auto Export app, add a REST API automation with this link (JSON, daily). Steps, sleep, heart rate, energy and weight arrive as one row per day.</p>
          <p><b>Apple Shortcuts / Zapier:</b> POST JSON to the link: <code>{`{"list": "${info.lists[0]?.label || 'List'}", "row": { … } }`}</code></p>
          <p className="dim">Lists: {info.lists.map(l => l.label).join(', ') || 'none yet'}. Keep the link private: anyone with it can add rows.</p>
        </div>
      )}
    </div>
  );
}
