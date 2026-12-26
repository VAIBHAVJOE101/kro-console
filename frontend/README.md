# KRO frontend

The console's web app. React 19 in plain JavaScript, built with Vite.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Install packages. Needs Node 22.12 or newer |
| `npm run dev` | Start on http://localhost:5173 and reload on change |
| `npm run build` | Build to `dist/`, which the backend includes in its jar |
| `npm test` | Run the tests |
| `npm run lint` | Check the code |

Start the backend first. The dev server passes `/api` on to `http://127.0.0.1:8080`. Set `KRO_BACKEND` to use another address.

## How it gets data

1. `src/api/client.js` sends requests to `/api` with the session cookie, and turns error responses into readable messages.
2. `src/api/hooks.js` has one hook per kind of data, such as `useFleet()` and `useList(cluster, 'pods')`. TanStack Query caches the answers and asks again every few seconds.
3. Pages call hooks. They never call `fetch` themselves.

```jsx
const pods = useList('my-cluster', 'pods');
if (pods.isPending) return <PageSkeleton />;
return pods.data.map(p => <div key={p.metadata.uid}>{p.metadata.name}</div>);
```

Logs arrive over server-sent events (`src/lib/follow.js`) and the shell uses a WebSocket (`src/lib/shell.js`). Both also work with short requests when an administrator chooses Polling under Settings, System. Changes are always sent as POST, because some networks refuse PUT and DELETE. There is no sample data here: sample or real, it all comes from the backend.

Buttons a person may not use are greyed out by `src/lib/access.js`. That is only for convenience. The backend checks every request again.

## Folders

| Folder | Contents |
| --- | --- |
| `api/` | Requests and data hooks |
| `pages/` | One file per page |
| `layout/` | Top bar, sidebar, search, notifications |
| `tools/` | Logs, shell, kubectl and the YAML editor, which open over any page |
| `components/` | Buttons, tables, dialogs, charts |
| `lib/` | Logic without a screen: kinds, permissions, YAML, diffs, kubectl commands |
| `styles/app.css` | Colors, type and all components, light and dark |

## Common changes

- **A nicer table for a kind:** add its columns and status in `src/lib/kinds.js`. Kinds without an entry still work, with name, namespace and age.
- **Colors:** edit the variables at the top of `src/styles/app.css`.
- **Overall size:** change `html{font-size:80%}` in the same file.
