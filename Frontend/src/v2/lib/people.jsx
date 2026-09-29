/**
 * Public profiles: the API client, the avatar people see, and the accent
 * colours a profile page can wear.
 */
import React from 'react';
import api from '../../lib/api.js';

async function call(p) {
  try { return (await p).data; }
  catch (err) {
    const e = new Error(err.response?.data?.error || err.message || 'Something went wrong.');
    e.status = err.response?.status;
    throw e;
  }
}

export const peopleApi = {
  me:        ()          => call(api.get('/people/me')),
  saveMe:    (patch)     => call(api.patch('/people/me', patch)),
  profile:   (handle)    => call(api.get(`/people/u/${encodeURIComponent(handle)}`)),
  follow:    (handle, on) => call(api.put(`/people/u/${encodeURIComponent(handle)}/follow`, { on })),
  following: ()          => call(api.get('/people/following')),
};

export const ACCENTS = ['#5b8aff', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b', '#22c55e', '#14b8a6', '#06b6d4'];
export const DEFAULT_ACCENT = '#5b8aff';
export const BIO_MAX = 100;

/** A person's picture, or their initial on their accent colour. */
export function Avatar({ profile, size = 36, className = '' }) {
  const accent = profile?.accent || DEFAULT_ACCENT;
  const initial = (profile?.name || profile?.handle || '?').trim()[0]?.toUpperCase() || '?';
  return (
    <span className={`pav ${className}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.42), '--pav': accent }} aria-hidden="true">
      {profile?.avatar ? <img src={profile.avatar} alt="" /> : initial}
    </span>
  );
}

/**
 * Shrink a picked image to a square of `px` (cropped to the centre) and
 * return it as a data URL small enough to store on the profile.
 */
export function resizeImage(file, px = 256) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|gif|heic|heif)$/.test(file.type)) return reject(new Error('Pick a PNG, JPEG or WebP image.'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = c.height = px;
      c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, px, px);
      URL.revokeObjectURL(url);
      const webp = c.toDataURL('image/webp', 0.85);
      resolve(webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image couldn’t be read.')); };
    img.src = url;
  });
}
