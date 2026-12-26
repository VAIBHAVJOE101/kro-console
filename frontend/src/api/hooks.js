import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { createAccess } from '../lib/access.js';
import { setCurrency } from '../lib/format.js';
import { describeKind } from '../lib/kinds.js';
import { api, query, resourcePath } from './client.js';

const LIVE = 5000;
const NONE = [];

export const useSession = () => useQuery({ queryKey: ['session'], queryFn: () => api.get('/session').then(s => { setCurrency(s.currency); return s; }), retry: false, staleTime: 60_000, refetchInterval: 60_000 });
export const useFleet = () => useQuery({ queryKey: ['fleet'], queryFn: () => api.get('/fleet'), refetchInterval: LIVE });
export const useAlerts = () => useQuery({ queryKey: ['alerts'], queryFn: () => api.get('/alerts'), refetchInterval: LIVE });

export function useAccess() {
  const session = useSession().data;
  const clusters = useFleet().data?.clusters;
  return useMemo(() => createAccess(session, clusters), [session, clusters]);
}

/** Version, kinds with counts, and namespaces of a cluster. */
export function useCluster(cluster) {
  return useQuery({
    queryKey: ['cluster', cluster],
    queryFn: () => api.get(`/clusters/${cluster}`),
    refetchInterval: 15_000,
    enabled: !!cluster,
    select: describeCluster,
  });
}
const describeCluster = d => {
  const kinds = d.kinds.map(k => ({ ...describeKind(k.kind), count: k.count }));
  return { ...d, kinds, kind: key => kinds.find(k => k.key === key) };
};

export const listQuery = (cluster, key) => ({ queryKey: ['list', cluster, key], queryFn: () => api.get(resourcePath(cluster, key)) });
/** Every object of a kind the person may see. Pass enabled=false when the cluster may not serve the kind. */
export const useList = (cluster, key, enabled = true) => useQuery({ ...listQuery(cluster, key), refetchInterval: LIVE, enabled: !!cluster && !!key && enabled });
export const useObject = (cluster, key, ns, name) =>
  useQuery({ queryKey: ['object', cluster, key, ns, name], queryFn: () => api.get(resourcePath(cluster, key, ns, name)), refetchInterval: LIVE, retry: (n, e) => n < 1 && !(e.status >= 400 && e.status < 500) });
export const useUsage = cluster => useQuery({ queryKey: ['usage', cluster], queryFn: () => api.get(`/clusters/${cluster}/usage`), refetchInterval: LIVE, enabled: !!cluster });

/** {metric: {cluster: [[time, value]]}} */
export const useMetrics = (metrics, clusters, range, points = 72) =>
  useQuery({
    queryKey: ['metrics', metrics, clusters, range, points],
    queryFn: () => api.get(`/metrics${query({ metric: metrics, cluster: clusters, range, points })}`),
    refetchInterval: range > 21_600 ? 30_000 : LIVE,
    enabled: clusters.length > 0,
    placeholderData: keepPreviousData,
  });

/** CPU and memory of one node, or of pods added together. */
export const useObjectMetrics = (cluster, key, ns, names, range, points = 60) =>
  useQuery({
    queryKey: ['object-metrics', cluster, key, ns, names, range, points],
    queryFn: () => api.get(`/clusters/${cluster}/metrics/${key}${query({ ns, name: names, range, points })}`),
    refetchInterval: LIVE * 2,
    enabled: names.length > 0,
    placeholderData: keepPreviousData,
  });

/** Requests, network and Kafka figures of one workload, as far as somebody measures them. */
export const useTraffic = (cluster, ns, workload, pod, group, range, points = 60) =>
  useQuery({
    queryKey: ['traffic', cluster, ns, workload, pod, group, range, points],
    queryFn: () => api.get(`/clusters/${cluster}/traffic${query({ ns, workload, pod, group, range, points })}`),
    refetchInterval: LIVE * 2,
    enabled: pod.length > 0,
    placeholderData: keepPreviousData,
  });

export const useAudit = (filter, limit) =>
  useQuery({ queryKey: ['audit', filter, limit], queryFn: () => api.get(`/audit${query({ ...filter, limit })}`), refetchInterval: LIVE, placeholderData: keepPreviousData });
export const useAuditSummary = filter =>
  useQuery({ queryKey: ['audit-summary', filter], queryFn: () => api.get(`/audit/summary${query(filter)}`), refetchInterval: LIVE, placeholderData: keepPreviousData });

export const rows = q => q.data || NONE;

/** After a change, ask again for whatever it may have touched. A second round catches rollouts that take a moment. */
export function useRefresh() {
  const client = useQueryClient();
  return () => {
    client.invalidateQueries();
    setTimeout(() => client.invalidateQueries({ refetchType: 'active' }), 1800);
  };
}
