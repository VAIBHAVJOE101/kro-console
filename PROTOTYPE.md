# KRO Console design prototype

The clickable design the real console was built from. The console itself is in `frontend` and `backend`; see [README.md](README.md).

Open `index.html` in a browser. There is nothing to install or build. The Inter typeface loads from Google Fonts when you are online; offline it falls back to a system font.

Everything is simulated in the browser with invented sample data. No cluster or OAuth provider is contacted. Reloading resets it.

## Sign-in

| Method | Signs in as |
| --- | --- |
| GitHub | Asha Raman, platform admin |
| Azure DevOps | Daniel Okafor, site reliability engineer |
| Password, then any six digits | Tomás Rivera, security auditor |

As Asha, use the account menu to view the console as anyone else and see permissions take effect.

## A walkthrough

1. Overview shows checkout failing. Choose Investigate to see the timeline, then Open checkout-api.
2. Read the logs, then Edit and raise `limits.memory` from 256Mi to 512Mi.
3. Review the diff and apply. Pods roll, the alerts resolve and the error rate falls.
4. Open the Audit log to see each step, with the change itself.

## Layout

- The button at the top left collapses the sidebar to icons, as does Ctrl+B. The choice is remembered.
- The sidebar lists clusters by tenant, then subscription.
- Details, logs, terminals and the YAML editor open in the center. Logs, terminals and the editor can also be docked to the bottom.
- Tables show the few columns worth a glance. Click a row for everything else.
- Sizes are in rem. Change `html{font-size:80%}` in `css/app.css` to make the whole desktop view larger or smaller.

- The bell lists alerts and recent changes. Ctrl+K searches everything, with a preview.
- Each cluster has a service map, and its overview has a pod map.
- The account menu has Appearance: light or dark, accent color and table row height.

## Files

- `kro-prototype-single-file.html`: the whole prototype in one file, for sending to someone
- `screens/`: a picture of each main screen
- `css/app.css`: colors, type and components, light and dark
- `js/data.js`: sample clusters, the resource catalog and metrics
- `js/ops.js`: permissions, audit log, changes to resources, kubectl
- `js/views.js`: pages. `js/extra.js`: maps, alert details, notifications and appearance. `js/dock.js`: logs, terminals and YAML editor. `js/app.js`: navigation and actions
