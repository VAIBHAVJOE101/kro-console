-- Clusters connected by API server address. The token is encrypted by the backend before it gets here.
alter table cluster add column api_server varchar(500);
alter table cluster add column ca_certificate text;
alter table cluster add column token_sealed text;
alter table cluster add column account varchar(400);
alter table cluster add column token_expires_at timestamp with time zone;
alter table cluster add column credentials_at timestamp with time zone;

create index access_grant_who on access_grant (who);

-- Failed sign-ins, shared by all backends. The id is a hash, so no addresses are kept.
create table signin_failure (
    id       varchar(64) primary key,
    failures integer not null,
    last_at  timestamp with time zone not null
);

-- Whoever adds an audit entry holds this row, so entries are added one at a time across all backends.
create table audit_lock (
    id integer primary key
);
insert into audit_lock (id) values (1);

-- Spring Session's own tables, so a sign-in survives a restart and works on every backend.
create table spring_session (
    primary_id            char(36) not null primary key,
    session_id            char(36) not null,
    creation_time         bigint not null,
    last_access_time      bigint not null,
    max_inactive_interval int not null,
    expiry_time           bigint not null,
    principal_name        varchar(200)
);
create unique index spring_session_ix1 on spring_session (session_id);
create index spring_session_ix2 on spring_session (expiry_time);
create index spring_session_ix3 on spring_session (principal_name);
create table spring_session_attributes (
    session_primary_id char(36) not null references spring_session (primary_id) on delete cascade,
    attribute_name     varchar(200) not null,
    attribute_bytes    bytea not null,
    primary key (session_primary_id, attribute_name)
);
