import { toYaml } from '../lib/yaml.js';

/** Starting points for new objects. Each takes the namespace. */
const STARTERS = {
  Deployment: ns => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: hello-web
  namespace: ${ns}
  labels:
    app: hello-web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: hello-web
  template:
    metadata:
      labels:
        app: hello-web
    spec:
      containers:
      - name: web
        image: docker.io/library/nginx:1.29
        ports:
        - containerPort: 80
        resources:
          requests:
            cpu: 50m
            memory: 64Mi
          limits:
            memory: 256Mi
`,
  Service: ns => `apiVersion: v1
kind: Service
metadata:
  name: hello-web
  namespace: ${ns}
spec:
  type: ClusterIP
  selector:
    app: hello-web
  ports:
  - name: http
    port: 80
    targetPort: 80
    protocol: TCP
`,
  ConfigMap: ns => `apiVersion: v1
kind: ConfigMap
metadata:
  name: hello-config
  namespace: ${ns}
data:
  LOG_LEVEL: info
  FEATURE_BANNER: "true"
`,
  Secret: ns => `apiVersion: v1
kind: Secret
metadata:
  name: hello-secret
  namespace: ${ns}
type: Opaque
data:
  TOKEN: c2FtcGxl
`,
  CronJob: ns => `apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly-report
  namespace: ${ns}
spec:
  schedule: "0 2 * * *"
  suspend: false
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: Never
          containers:
          - name: report
            image: registry.example.com/batch/report:1.0.0
`,
  Namespace: () => `apiVersion: v1
kind: Namespace
metadata:
  name: new-team
  labels:
    team: new-team
spec: {}
`,
  CustomResourceDefinition: () => `apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: storefeatures.retail.example.com
spec:
  group: retail.example.com
  scope: Namespaced
  names:
    kind: StoreFeature
    plural: storefeatures
    singular: storefeature
    shortNames:
    - sf
  versions:
  - name: v1alpha1
    served: true
    storage: true
    schema:
      openAPIV3Schema:
        type: object
        x-kubernetes-preserve-unknown-fields: true
`,
};

/** Kinds without a starter begin as a copy of an existing object, which shows the fields this cluster expects. */
export function template(kind, namespace, example) {
  if (STARTERS[kind.kind]) return STARTERS[kind.kind](namespace);
  const metadata = { name: `new-${kind.kind.toLowerCase()}`, ...(kind.namespaced ? { namespace } : {}) };
  if (example) {
    const { status: _, ...rest } = example;
    return toYaml({ ...rest, metadata });
  }
  return toYaml({ apiVersion: kind.group ? `${kind.group}/${kind.version}` : kind.version, kind: kind.kind, metadata, spec: {} });
}
