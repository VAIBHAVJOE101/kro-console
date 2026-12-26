-- H2 cannot index an expression, and its audit log is not locked against changes. It is for local use only.
create index app_user_mail on app_user (mail);
