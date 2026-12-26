create table tenant (
    id     varchar(64) primary key,
    name   varchar(200) not null,
    domain varchar(200)
);

create table subscription (
    id        varchar(64) primary key,
    tenant    varchar(64) not null references tenant (id),
    name      varchar(200) not null,
    reference varchar(100),
    owner     varchar(200),
    budget    integer,
    spend     integer,
    added_at  timestamp with time zone not null
);

create table cluster (
    id             varchar(200) primary key,
    subscription   varchar(64) not null references subscription (id),
    environment    varchar(20) not null,
    region         varchar(100),
    source         varchar(20) not null,
    context        varchar(300),
    prometheus_url varchar(500),
    added_at       timestamp with time zone not null
);

create table app_user (
    id            varchar(200) primary key,
    name          varchar(200) not null,
    mail          varchar(300),
    via           varchar(40) not null,
    title         varchar(200),
    team_list     varchar(4000),
    service       boolean not null,
    sample        boolean not null,
    password_hash varchar(200),
    last_seen     timestamp with time zone
);

create table app_role (
    id          varchar(64) primary key,
    name        varchar(100) not null,
    description varchar(500),
    built_in    boolean not null,
    permissions varchar(8000) not null
);

create table access_grant (
    id         varchar(64) primary key,
    who        varchar(300) not null,
    role_id    varchar(64) not null references app_role (id),
    scope      varchar(2000) not null,
    granted_by varchar(200) not null,
    granted_at timestamp with time zone not null,
    expires_at timestamp with time zone
);

create table alert_state (
    alert_id   varchar(400) primary key,
    state      varchar(20) not null,
    changed_by varchar(200) not null,
    changed_at timestamp with time zone not null,
    until_at   timestamp with time zone
);

-- Entries are only ever inserted. Each hash covers the entry and the hash before it.
create table audit_event (
    seq           bigint primary key,
    at            timestamp with time zone not null,
    user_id       varchar(200) not null,
    type          varchar(20) not null,
    result        varchar(20) not null,
    cluster       varchar(200),
    namespace     varchar(300),
    name          varchar(300),
    body          text not null,
    previous_hash varchar(64) not null,
    hash          varchar(64) not null
);
create index audit_event_at on audit_event (at);
create index audit_event_object on audit_event (cluster, name);
