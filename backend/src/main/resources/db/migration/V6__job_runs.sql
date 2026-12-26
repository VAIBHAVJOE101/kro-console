-- The last run of each background job, for the Settings page.
create table job_run (
    id       varchar(40) primary key,
    began_at timestamp with time zone not null,
    took_ms  bigint not null,
    problem  varchar(500)
);
