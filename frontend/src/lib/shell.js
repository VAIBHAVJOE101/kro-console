import { api, query } from '../api/client.js';

const encoder = new TextEncoder();
const toBase64 = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
const fromBase64 = text => Uint8Array.from(atob(text || ''), c => c.charCodeAt(0));

/** where has cluster, ns, pod and container. Keys and output travel as bytes over a WebSocket. */
function streamed(where, { opened, output, ended }) {
  const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/ws/exec${query(where)}`);
  socket.binaryType = 'arraybuffer';
  const say = data => socket.readyState === WebSocket.OPEN && socket.send(data);
  socket.onopen = opened;
  socket.onmessage = e => output(typeof e.data === 'string' ? encoder.encode(e.data) : new Uint8Array(e.data));
  socket.onclose = e => ended(e.reason || (e.code === 1006 ? 'The connection was refused or lost' : 'The shell has ended'));
  return {
    type: text => say(encoder.encode(text)),
    size: (columns, rows) => say(JSON.stringify({ columns, rows })),
    close: () => {
      socket.onclose = null;
      socket.close();
    },
  };
}

/** The same in single requests. Keys wait for the request before them, so they arrive in order. */
function polled(where, { opened, output, ended }) {
  let id;
  let closed = false;
  let typed = '';
  let size;
  let sending = false;
  const stop = why => {
    if (closed) return;
    closed = true;
    ended(why);
  };
  const send = async () => {
    if (sending || !id || closed || (!typed && !size)) return;
    sending = true;
    const body = { ...size, ...(typed && { bytes: toBase64(encoder.encode(typed)) }) };
    typed = '';
    size = undefined;
    try {
      await api.post(`/shell/${id}/input`, body);
    } catch (e) {
      stop(e.message);
    }
    sending = false;
    send();
  };
  const listen = async () => {
    let from = 0;
    let failures = 0;
    while (!closed) {
      try {
        const answer = await api.post(`/shell/${id}/output`, { from });
        failures = 0;
        if (closed) return;
        from = answer.next;
        if (answer.bytes) output(fromBase64(answer.bytes));
        if (answer.ended) stop(answer.ended);
      } catch (e) {
        // One lost answer does no harm: the next request asks for the same output again.
        if (e.status && e.status < 500 || ++failures > 3) stop(e.message);
        else await new Promise(done => { setTimeout(done, 1000); });
      }
    }
  };
  api.post('/shell', where).then(r => {
    id = r.id;
    if (closed) return void api.post(`/shell/${id}/close`).catch(() => {});
    opened();
    send();
    listen();
  }, e => stop(e.message));
  return {
    type: text => {
      typed += text;
      send();
    },
    size: (columns, rows) => {
      size = { columns, rows };
      send();
    },
    close: () => {
      const open = !closed && id;
      closed = true;
      if (open) api.post(`/shell/${id}/close`).catch(() => {});
    },
  };
}

export const openShell = (live, where, events) => (live === 'poll' ? polled : streamed)(where, events);
