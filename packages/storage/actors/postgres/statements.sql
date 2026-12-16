-- admit
update "utils_actors"."actors" set "next" = ($1::text)::int4, "ready" = ($2::text)::bigint where ("utils_actors"."actors"."scope" = $3::text) and ("utils_actors"."actors"."kind" = $4::text) and ("utils_actors"."actors"."id" = $5::text);

-- admit.leased
update "utils_actors"."actors" set "next" = ($1::text)::int4, "ready" = ($2::text)::bigint where ("utils_actors"."actors"."scope" = $3::text) and ("utils_actors"."actors"."kind" = $4::text) and ("utils_actors"."actors"."id" = $5::text);

-- advance
update "utils_actors"."actors" set "state" = ($1::text)::jsonb, "head" = ($2::text)::int4, "ready" = ($3::text)::bigint where ("utils_actors"."actors"."scope" = $4::text) and ("utils_actors"."actors"."kind" = $5::text) and ("utils_actors"."actors"."id" = $6::text);

-- advance.empty
update "utils_actors"."actors" set "state" = ($1::text)::jsonb, "head" = ($2::text)::int4, "ready" = cast(null as bigint) where ("utils_actors"."actors"."scope" = $3::text) and ("utils_actors"."actors"."kind" = $4::text) and ("utils_actors"."actors"."id" = $5::text);

-- alarm
update "utils_actors"."actors" set "alarm_at" = ($1::text)::bigint, "alarm_input" = ($2::text)::jsonb, "alarm_generation" = ($3::text)::int4 where ("utils_actors"."actors"."scope" = $4::text) and ("utils_actors"."actors"."kind" = $5::text) and ("utils_actors"."actors"."id" = $6::text);

-- alarm.cancel
update "utils_actors"."actors" set "alarm_at" = cast(null as bigint), "alarm_input" = cast(null as jsonb), "alarm_generation" = cast(null as int4) where ("utils_actors"."actors"."scope" = $1::text) and ("utils_actors"."actors"."kind" = $2::text) and ("utils_actors"."actors"."id" = $3::text);

-- append
insert into "utils_actors"."messages" ("scope", "kind", "id", "key", "fingerprint", "sequence", "input", "status") values ($1::text, $2::text, $3::text, $4::text, $5::text, ($6::text)::int4, ($7::text)::jsonb, $8::text);

-- audit
insert into "utils_actors"."repairs" ("scope", "kind", "id", "sequence", "generation", "action", "operator", "reason", "at") values ($1::text, $2::text, $3::text, ($4::text)::int4, ($5::text)::bigint, $6::text, $7::text, $8::text, ($9::text)::bigint);

-- block
update "utils_actors"."messages" set "status" = $1::text where (("utils_actors"."messages"."scope" = $2::text) and ("utils_actors"."messages"."kind" = $3::text) and ("utils_actors"."messages"."id" = $4::text)) and ("utils_actors"."messages"."sequence" = ($5::text)::int4) and ("utils_actors"."messages"."key" = $6::text) and ("utils_actors"."messages"."status" = $7::text) returning ("utils_actors"."messages"."sequence")::int4 as "sequence";

-- clock
select (((extract(epoch from clock_timestamp()) * 1000)::double precision) * 1000)::int8::text as "now";

-- compact
update "utils_actors"."messages" set "input" = ($1::text)::jsonb, "reply" = cast(null as jsonb), "expired" = $2::boolean where (("utils_actors"."messages"."scope" = $3::text) and ("utils_actors"."messages"."kind" = $4::text) and ("utils_actors"."messages"."id" = $5::text)) and ("utils_actors"."messages"."sequence" in (($6::text)::int4, ($7::text)::int4));

-- compactable
select ("utils_actors"."messages"."sequence")::int4 as "sequence" from "utils_actors"."messages" where (("utils_actors"."messages"."scope" = $1::text) and ("utils_actors"."messages"."kind" = $2::text) and ("utils_actors"."messages"."id" = $3::text)) and ("utils_actors"."messages"."sequence" <= ($4::text)::int4) and ("utils_actors"."messages"."status" = $5::text) and (not "utils_actors"."messages"."expired") order by "utils_actors"."messages"."sequence" asc limit $6::bigint;

-- create
insert into "utils_actors"."actors" ("scope", "kind", "id", "version", "state") values ($1::text, $2::text, $3::text, $4::text, ($5::text)::jsonb) on conflict ("scope", "kind", "id") do nothing;

-- due
select ("utils_actors"."actors"."scope")::text as "scope", ("utils_actors"."actors"."kind")::text as "kind", ("utils_actors"."actors"."id")::text as "id", ("utils_actors"."actors"."version")::text as "version", ("utils_actors"."actors"."state")::text as "state", ("utils_actors"."actors"."head")::int4 as "head", ("utils_actors"."actors"."next")::int4 as "next", ("utils_actors"."actors"."generation")::text as "generation", ("utils_actors"."actors"."ready")::text as "ready", ("utils_actors"."actors"."blocked")::boolean as "blocked", ("utils_actors"."actors"."alarm_at")::text as "alarm_at", ("utils_actors"."actors"."alarm_input")::text as "alarm_input", ("utils_actors"."actors"."alarm_generation")::int4 as "alarm_generation" from "utils_actors"."actors" where ("utils_actors"."actors"."scope" = $1::text) and ("utils_actors"."actors"."kind" = $2::text) and ("utils_actors"."actors"."version" = $3::text) and ("utils_actors"."actors"."alarm_at" <= cast("floor"((extract(epoch from "statement_timestamp"()) * 1000)::double precision) as bigint)) and (not "utils_actors"."actors"."blocked") order by "utils_actors"."actors"."alarm_at" asc, "utils_actors"."actors"."id" asc limit $4::bigint for update skip locked;

-- eligible
select ("utils_actors"."actors"."scope")::text as "scope", ("utils_actors"."actors"."kind")::text as "kind", ("utils_actors"."actors"."id")::text as "id", ("utils_actors"."actors"."version")::text as "version", ("utils_actors"."actors"."state")::text as "state", ("utils_actors"."actors"."head")::int4 as "head", ("utils_actors"."actors"."next")::int4 as "next", ("utils_actors"."actors"."generation")::text as "generation", ("utils_actors"."actors"."ready")::text as "ready", ("utils_actors"."actors"."blocked")::boolean as "blocked", ("utils_actors"."actors"."alarm_at")::text as "alarm_at", ("utils_actors"."actors"."alarm_input")::text as "alarm_input", ("utils_actors"."actors"."alarm_generation")::int4 as "alarm_generation" from "utils_actors"."actors" where ("utils_actors"."actors"."scope" = $1::text) and ("utils_actors"."actors"."kind" = $2::text) and ("utils_actors"."actors"."version" = $3::text) and ("utils_actors"."actors"."ready" <= cast("floor"((extract(epoch from "statement_timestamp"()) * 1000)::double precision) as bigint)) order by "utils_actors"."actors"."ready" asc, "utils_actors"."actors"."id" asc limit $4::bigint for update skip locked;

-- head
select ("utils_actors"."messages"."key")::text as "key", ("utils_actors"."messages"."input")::text as "input", ("utils_actors"."messages"."status")::text as "status" from "utils_actors"."messages" where (("utils_actors"."messages"."scope" = $1::text) and ("utils_actors"."messages"."kind" = $2::text) and ("utils_actors"."messages"."id" = $3::text)) and ("utils_actors"."messages"."sequence" = ($4::text)::int4);

-- history
select ("utils_actors"."repairs"."generation")::text as "generation", ("utils_actors"."repairs"."action")::text as "action", ("utils_actors"."repairs"."operator")::text as "operator", ("utils_actors"."repairs"."reason")::text as "reason", ("utils_actors"."repairs"."at")::text as "at" from "utils_actors"."repairs" join "utils_actors"."messages" on ("utils_actors"."repairs"."scope" = "utils_actors"."messages"."scope") and ("utils_actors"."repairs"."kind" = "utils_actors"."messages"."kind") and ("utils_actors"."repairs"."id" = "utils_actors"."messages"."id") and ("utils_actors"."repairs"."sequence" = "utils_actors"."messages"."sequence") join "utils_actors"."actors" on ("utils_actors"."actors"."scope" = "utils_actors"."messages"."scope") and ("utils_actors"."actors"."kind" = "utils_actors"."messages"."kind") and ("utils_actors"."actors"."id" = "utils_actors"."messages"."id") where (("utils_actors"."messages"."scope" = $1::text) and ("utils_actors"."messages"."kind" = $2::text) and ("utils_actors"."messages"."id" = $3::text)) and ("utils_actors"."messages"."sequence" = ($4::text)::int4) and ("utils_actors"."messages"."key" = $5::text) and ("utils_actors"."actors"."version" = $6::text) and ("utils_actors"."repairs"."generation" > ($7::text)::bigint) order by "utils_actors"."repairs"."generation" asc limit $8::bigint;

-- keyed
select ("utils_actors"."messages"."sequence")::int4 as "sequence", ("utils_actors"."messages"."fingerprint")::text as "fingerprint" from "utils_actors"."messages" where (("utils_actors"."messages"."scope" = $1::text) and ("utils_actors"."messages"."kind" = $2::text) and ("utils_actors"."messages"."id" = $3::text)) and ("utils_actors"."messages"."key" = $4::text);

-- lease
update "utils_actors"."actors" set "generation" = ($1::text)::bigint, "ready" = ($2::text)::bigint where ("utils_actors"."actors"."scope" = $3::text) and ("utils_actors"."actors"."kind" = $4::text) and ("utils_actors"."actors"."id" = $5::text);

-- lock
select ("utils_actors"."actors"."scope")::text as "scope", ("utils_actors"."actors"."kind")::text as "kind", ("utils_actors"."actors"."id")::text as "id", ("utils_actors"."actors"."version")::text as "version", ("utils_actors"."actors"."state")::text as "state", ("utils_actors"."actors"."head")::int4 as "head", ("utils_actors"."actors"."next")::int4 as "next", ("utils_actors"."actors"."generation")::text as "generation", ("utils_actors"."actors"."ready")::text as "ready", ("utils_actors"."actors"."blocked")::boolean as "blocked", ("utils_actors"."actors"."alarm_at")::text as "alarm_at", ("utils_actors"."actors"."alarm_input")::text as "alarm_input", ("utils_actors"."actors"."alarm_generation")::int4 as "alarm_generation" from "utils_actors"."actors" where ("utils_actors"."actors"."scope" = $1::text) and ("utils_actors"."actors"."kind" = $2::text) and ("utils_actors"."actors"."id" = $3::text) for update;

-- migration.auditable
select (to_regclass($1::text) is not null)::boolean as "present";

-- migration.complete
select ((to_regclass($1::text) is not null) and (to_regclass($2::text) is not null))::boolean as "present";

-- migration.install.0
create schema if not exists "utils_actors";

-- migration.install.1
create table if not exists "utils_actors"."version" ("id" boolean not null default true::boolean, "revision" int4 not null, primary key ("id"), check ("id"));

-- migration.install.2
insert into "utils_actors"."version" ("revision") values (($1::text)::int4) on conflict do nothing;

-- migration.install.3
create table if not exists "utils_actors"."actors" ("scope" text not null, "kind" text not null, "id" text not null, "version" text not null, "state" jsonb not null, "head" int4 not null default ('1'::text)::int4, "next" int4 not null default ('1'::text)::int4, "generation" bigint not null default ('0'::text)::bigint, "ready" bigint, "blocked" boolean not null default false::boolean, "alarm_at" bigint, "alarm_input" jsonb, "alarm_generation" int4, primary key ("scope", "kind", "id"), check ("head" >= ('1'::text)::int4), check ("head" <= "next"), check ("next" <= ('4097'::text)::int4), check ("generation" >= ('0'::text)::bigint), check (("ready" is not null) = (("head" < "next") and ("blocked" = false::boolean))));

-- migration.install.4
create index if not exists "actors_ready" on "utils_actors"."actors" ("scope", "kind", "version", "ready", "id") where "ready" is not null;

-- migration.install.5
create table if not exists "utils_actors"."messages" ("scope" text not null, "kind" text not null, "id" text not null, "sequence" int4 not null, "key" text not null, "fingerprint" text not null, "input" jsonb not null, "status" text not null, "reply" jsonb, "expired" boolean not null default false::boolean, "skipped" boolean not null default false::boolean, primary key ("scope", "kind", "id", "sequence"), unique ("scope", "kind", "id", "key"), check ("sequence" between ('1'::text)::int4 and ('4096'::text)::int4), check ("status" in ('pending'::text, 'committed'::text, 'blocked'::text)), check (("status" = 'committed'::text) or ("reply" is null)), foreign key ("scope", "kind", "id") references "utils_actors"."actors" ("scope", "kind", "id"));

-- migration.install.6
create index if not exists "actors_alarm" on "utils_actors"."actors" ("scope", "kind", "version", "alarm_at", "id") where ("alarm_at" is not null) and (not "blocked");

-- migration.install.7
create table if not exists "utils_actors"."repairs" ("scope" text not null, "kind" text not null, "id" text not null, "sequence" int4 not null, "generation" bigint not null, "action" text not null, "operator" text not null, "reason" text not null, "at" bigint not null, primary key ("scope", "kind", "id", "sequence", "generation"), foreign key ("scope", "kind", "id", "sequence") references "utils_actors"."messages" ("scope", "kind", "id", "sequence"));

-- migration.installed
select (to_regclass($1::text) is not null)::boolean as "present";

-- migration.lock
select ("pg_advisory_xact_lock"(($1::text)::bigint))::text as "locked";

-- migration.maintenance.0
alter table "utils_actors"."messages" add column if not exists "expired" boolean not null default false::boolean;

-- migration.maintenance.1
alter table "utils_actors"."messages" add column if not exists "skipped" boolean not null default false::boolean;

-- migration.maintenance.2
create table if not exists "utils_actors"."repairs" ("scope" text not null, "kind" text not null, "id" text not null, "sequence" int4 not null, "generation" bigint not null, "action" text not null, "operator" text not null, "reason" text not null, "at" bigint not null, primary key ("scope", "kind", "id", "sequence", "generation"), foreign key ("scope", "kind", "id", "sequence") references "utils_actors"."messages" ("scope", "kind", "id", "sequence"));

-- migration.maintenance.3
update "utils_actors"."version" set "revision" = ($1::text)::int4 where "utils_actors"."version"."id";

-- migration.stored
select ("utils_actors"."version"."revision")::int4 as "revision" from "utils_actors"."version" where "utils_actors"."version"."id";

-- migration.upgrade.0
alter table "utils_actors"."actors" add column if not exists "alarm_at" bigint;

-- migration.upgrade.1
alter table "utils_actors"."actors" add column if not exists "alarm_input" jsonb;

-- migration.upgrade.2
alter table "utils_actors"."actors" add column if not exists "alarm_generation" int4;

-- migration.upgrade.3
create index if not exists "actors_alarm" on "utils_actors"."actors" ("scope", "kind", "version", "alarm_at", "id") where ("alarm_at" is not null) and (not "blocked");

-- pause
update "utils_actors"."actors" set "blocked" = $1::boolean, "ready" = cast(null as bigint) where ("utils_actors"."actors"."scope" = $2::text) and ("utils_actors"."actors"."kind" = $3::text) and ("utils_actors"."actors"."id" = $4::text);

-- repair
update "utils_actors"."messages" set "status" = $1::text, "skipped" = $2::boolean where (("utils_actors"."messages"."scope" = $3::text) and ("utils_actors"."messages"."kind" = $4::text) and ("utils_actors"."messages"."id" = $5::text)) and ("utils_actors"."messages"."sequence" = ($6::text)::int4) and ("utils_actors"."messages"."key" = $7::text) and ("utils_actors"."messages"."status" = $8::text) returning ("utils_actors"."messages"."sequence")::int4 as "sequence";

-- repair.skip
update "utils_actors"."messages" set "status" = $1::text, "skipped" = $2::boolean where (("utils_actors"."messages"."scope" = $3::text) and ("utils_actors"."messages"."kind" = $4::text) and ("utils_actors"."messages"."id" = $5::text)) and ("utils_actors"."messages"."sequence" = ($6::text)::int4) and ("utils_actors"."messages"."key" = $7::text) and ("utils_actors"."messages"."status" = $8::text) returning ("utils_actors"."messages"."sequence")::int4 as "sequence";

-- reply
update "utils_actors"."messages" set "status" = $1::text, "reply" = ($2::text)::jsonb where (("utils_actors"."messages"."scope" = $3::text) and ("utils_actors"."messages"."kind" = $4::text) and ("utils_actors"."messages"."id" = $5::text)) and ("utils_actors"."messages"."sequence" = ($6::text)::int4) and ("utils_actors"."messages"."key" = $7::text) and ("utils_actors"."messages"."status" = $8::text) returning ("utils_actors"."messages"."sequence")::int4 as "sequence";

-- reply.null
update "utils_actors"."messages" set "status" = $1::text, "reply" = cast(null as jsonb) where (("utils_actors"."messages"."scope" = $2::text) and ("utils_actors"."messages"."kind" = $3::text) and ("utils_actors"."messages"."id" = $4::text)) and ("utils_actors"."messages"."sequence" = ($5::text)::int4) and ("utils_actors"."messages"."key" = $6::text) and ("utils_actors"."messages"."status" = $7::text) returning ("utils_actors"."messages"."sequence")::int4 as "sequence";

-- resume
update "utils_actors"."actors" set "blocked" = $1::boolean, "head" = ($2::text)::int4, "ready" = ($3::text)::bigint, "generation" = ($4::text)::bigint where ("utils_actors"."actors"."scope" = $5::text) and ("utils_actors"."actors"."kind" = $6::text) and ("utils_actors"."actors"."id" = $7::text);

-- resume.empty
update "utils_actors"."actors" set "blocked" = $1::boolean, "head" = ($2::text)::int4, "ready" = cast(null as bigint), "generation" = ($3::text)::bigint where ("utils_actors"."actors"."scope" = $4::text) and ("utils_actors"."actors"."kind" = $5::text) and ("utils_actors"."actors"."id" = $6::text);

-- status
select ("utils_actors"."messages"."status")::text as "status", ("utils_actors"."messages"."reply")::text as "reply", ("utils_actors"."messages"."expired")::boolean as "expired", ("utils_actors"."messages"."skipped")::boolean as "skipped" from "utils_actors"."messages" join "utils_actors"."actors" on ("utils_actors"."actors"."scope" = "utils_actors"."messages"."scope") and ("utils_actors"."actors"."kind" = "utils_actors"."messages"."kind") and ("utils_actors"."actors"."id" = "utils_actors"."messages"."id") where (("utils_actors"."messages"."scope" = $1::text) and ("utils_actors"."messages"."kind" = $2::text) and ("utils_actors"."messages"."id" = $3::text)) and ("utils_actors"."messages"."sequence" = ($4::text)::int4) and ("utils_actors"."messages"."key" = $5::text) and ("utils_actors"."actors"."version" = $6::text);

-- timeout
select (set_config($1::text, $2::text, true))::text as "value";
