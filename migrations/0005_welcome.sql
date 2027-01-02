-- Whether someone has seen the short introduction. People who were already here don't need it.
alter table "user" add column "welcomed" integer;
update "user" set "welcomed" = 1;
