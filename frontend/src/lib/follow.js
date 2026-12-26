import { api, query } from '../api/client.js';

/** Follows logs over one stream. what has pod (a list), container, tail and previous. line gets the pod and the text. */
function streamed(path, what, { opened, line, ended, lost }) {
  const source = new EventSource(`/api${path}/stream${query(what)}`);
  source.onopen = opened;
  source.onmessage = e => {
    const { pod, text } = JSON.parse(e.data);
    line(pod, text);
  };
  source.addEventListener('end', () => {
    source.close();
    ended();
  });
  source.onerror = () => {
    // The browser would reconnect and send every line again, so stop and say so instead.
    source.close();
    lost();
  };
  return () => source.close();
}

/** Asks every few seconds for what is new since the last line of each pod. */
function polled(path, what, seconds, { opened, line, ended, lost }) {
  const last = new Map();
  let timer;
  let failures = 0;
  let closed = false;
  const ask = async () => {
    try {
      const batch = await api.get(`${path}/since${query({ ...what })}${what.pod.map(p => `&after=${encodeURIComponent(last.get(p) || '')}`).join('')}`);
      if (closed) return;
      failures = 0;
      opened();
      batch.lines.forEach(l => {
        last.set(l.pod, l.text.split(' ', 1)[0]);
        line(l.pod, l.text);
      });
      if (batch.ended) return void ended();
    } catch (e) {
      if (closed) return;
      if (e.status && e.status < 500 || ++failures > 3) return void lost();
    }
    timer = setTimeout(ask, seconds * 1000);
  };
  ask();
  return () => {
    closed = true;
    clearTimeout(timer);
  };
}

export const followLogs = (connection, path, what, events) => (connection?.live === 'poll' ? polled(path, what, connection.seconds, events) : streamed(path, what, events));
