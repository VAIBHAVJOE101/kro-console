export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const cookie = name => decodeURIComponent(document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] || '');
let onSignedOut = () => {};
export const whenSignedOut = f => {
  onSignedOut = f;
};

async function send(method, path, body, headers = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      // The backend only accepts changes that repeat its cookie in this header, which other sites cannot read.
      headers: { ...(method === 'GET' ? {} : { 'X-XSRF-TOKEN': cookie('XSRF-TOKEN') }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'The backend does not answer. Check that it is running.');
  }
  const text = await response.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // plain text, such as logs
  }
  if (response.ok) return data;
  if (response.status === 401 && !path.startsWith('/auth/')) onSignedOut();
  throw new ApiError(response.status, data?.detail || (response.status >= 502 ? 'The backend does not answer. Check that it is running.' : `The request failed (${response.status}).`));
}

export const api = {
  get: (path, headers) => send('GET', path, undefined, headers),
  post: (path, body = {}, headers) => send('POST', path, body, headers),
  // Some networks in front of the console, Akamai among them, refuse PUT and DELETE. So everything that changes something is a POST.
  delete: (path, headers) => send('POST', `${path}/delete`, {}, headers),
};

/** Builds a query string. Empty values are left out and arrays repeat the name. */
export function query(params) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => [v].flat().forEach(x => x !== undefined && x !== null && x !== '' && q.append(k, x)));
  return q.size ? `?${q}` : '';
}

const e = encodeURIComponent;
export const resourcePath = (cluster, key, ns, name) => `/clusters/${e(cluster)}/resources/${e(key)}${name ? `/${e(ns || '-')}/${e(name)}` : ''}`;
