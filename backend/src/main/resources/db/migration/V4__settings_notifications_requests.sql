-- What administrators change on the Settings page. Secrets inside body are encrypted by the backend first.
create table app_setting (
    id         varchar(40) primary key,
    body       text not null,
    changed_by varchar(200) not null,
    changed_at timestamp with time zone not null
);

-- Messages on their way to Teams or email. They wait here, so a restart or an outage does not lose them.
create table notification (
    id         varchar(64) primary key,
    channel    varchar(20) not null,
    title      varchar(500) not null,
    body       text not null,
    recipient  varchar(300),
    state      varchar(20) not null,
    attempts   integer not null,
    problem    varchar(500),
    created_at timestamp with time zone not null,
    next_at    timestamp with time zone not null
);
create index notification_due on notification (state, next_at);

-- Alerts that were already announced, so several backends announce each one once.
create table announced_alert (
    id      varchar(500) primary key,
    cluster varchar(200) not null,
    seen_at timestamp with time zone not null
);

create table access_request (
    id          varchar(64) primary key,
    person      varchar(200) not null references app_user (id),
    role_id     varchar(64) not null,
    scope       varchar(2000) not null,
    hours       integer,
    wanted      varchar(300),
    reason      varchar(500) not null,
    state       varchar(20) not null,
    created_at  timestamp with time zone not null,
    decided_by  varchar(200),
    decided_at  timestamp with time zone,
    answer      varchar(500)
);
create index access_request_state on access_request (state, created_at);
