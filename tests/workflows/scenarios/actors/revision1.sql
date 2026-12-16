-- Frozen revision-one schema and a partially drained mailbox for the upgrade drill.
create schema if not exists "utils_actors";

create table if not exists "utils_actors"."version" ("id" boolean not null default true::boolean, "revision" int4 not null, primary key ("id"), check ("id"));

insert into "utils_actors"."version" ("revision") values (1) on conflict do nothing;

create table if not exists "utils_actors"."actors" ("scope" text not null, "kind" text not null, "id" text not null, "version" text not null, "state" jsonb not null, "head" int4 not null default ('1'::text)::int4, "next" int4 not null default ('1'::text)::int4, "generation" bigint not null default ('0'::text)::bigint, "ready" bigint, "blocked" boolean not null default false::boolean, primary key ("scope", "kind", "id"), check ("head" >= ('1'::text)::int4), check ("head" <= "next"), check ("next" <= ('4097'::text)::int4), check ("generation" >= ('0'::text)::bigint), check (("ready" is not null) = (("head" < "next") and ("blocked" = false::boolean))));

create index if not exists "actors_ready" on "utils_actors"."actors" ("scope", "kind", "version", "ready", "id") where "ready" is not null;

create table if not exists "utils_actors"."messages" ("scope" text not null, "kind" text not null, "id" text not null, "sequence" int4 not null, "key" text not null, "fingerprint" text not null, "input" jsonb not null, "status" text not null, "reply" jsonb, primary key ("scope", "kind", "id", "sequence"), unique ("scope", "kind", "id", "key"), check ("sequence" between ('1'::text)::int4 and ('4096'::text)::int4), check ("status" in ('pending'::text, 'committed'::text, 'blocked'::text)), check (("status" = 'committed'::text) or ("reply" is null)), foreign key ("scope", "kind", "id") references "utils_actors"."actors" ("scope", "kind", "id"));

insert into utils_actors.actors (scope, kind, id, version, state, head, next, generation, ready)
values ('upgrade', 'alarm-counter', 'counter', '1', '3', 2, 3, 2, 0);

insert into utils_actors.messages (scope, kind, id, sequence, key, fingerprint, input, status, reply)
values
  ('upgrade', 'alarm-counter', 'counter', 1, 'first', 'legacy-fixture-1', '{"by":3}', 'committed', '3'),
  ('upgrade', 'alarm-counter', 'counter', 2, 'second', 'legacy-fixture-2', '{"by":4}', 'pending', null);
