-- How a cluster, a namespace or one workload is optimized. Empty namespace, kind and name mean the wider scope.
create table optimization_policy (
    id         varchar(64) primary key,
    cluster    varchar(200) not null references cluster (id) on delete cascade,
    namespace  varchar(300) not null,
    kind       varchar(100) not null,
    name       varchar(300) not null,
    body       text not null,
    owner      varchar(200) not null,
    owner_name varchar(300) not null,
    changed_at timestamp with time zone not null,
    unique (cluster, namespace, kind, name)
);

-- Every change the optimizer made, with what is needed to take it back.
create table optimization_run (
    id           varchar(64) primary key,
    cluster      varchar(200) not null references cluster (id) on delete cascade,
    namespace    varchar(300) not null,
    kind_key     varchar(100) not null,
    kind         varchar(100) not null,
    name         varchar(300) not null,
    type         varchar(20) not null,
    before_state text not null,
    after_state  text not null,
    saving       double precision not null,
    state        varchar(20) not null,
    automatic    boolean not null,
    by_name      varchar(300) not null,
    note         varchar(500),
    created_at   timestamp with time zone not null,
    check_until  timestamp with time zone
);
create index optimization_run_time on optimization_run (created_at);
create index optimization_run_state on optimization_run (state, cluster);

-- One row per container of a workload and hour. The recommendations are made from this.
create table workload_usage (
    cluster   varchar(200) not null references cluster (id) on delete cascade,
    namespace varchar(300) not null,
    kind      varchar(100) not null,
    name      varchar(300) not null,
    container varchar(300) not null,
    hour_at   timestamp with time zone not null,
    cpu_max   double precision not null,
    mem_max   double precision not null,
    primary key (cluster, namespace, kind, name, container, hour_at)
);
create index workload_usage_hour on workload_usage (hour_at);

-- What a cluster costs per day at the prices of that day.
create table cost_day (
    cluster  varchar(200) not null references cluster (id) on delete cascade,
    day_on   date not null,
    nodes    double precision not null,
    reserved double precision not null,
    used     double precision not null,
    primary key (cluster, day_on)
);

-- Lets one backend at a time do a job that must not run twice.
create table job_lease (
    id       varchar(40) primary key,
    until_at timestamp with time zone not null
);
