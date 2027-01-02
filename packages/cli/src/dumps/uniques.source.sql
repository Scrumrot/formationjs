-- The database behind uniques.sql: every way Postgres states that no two rows
-- share a value, the ones a schema can say and the ones it cannot. Each table
-- says what its rules should come to.
--
-- uniques.sql is what `pg_dump --schema-only` printed for it, as it printed
-- it. To make it again, load this into an empty database of a Postgres 18
-- and dump that: see the top of dump-schema.test.ts.

create extension citext;

create collation no_case (provider = icu, locale = 'und-u-ks-level2', deterministic = false);

create table teams (
  id uuid primary key default gen_random_uuid(),
  slug varchar(60) not null unique
);

-- Each of these is carried.
create table members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams (id),
  name varchar(80) not null,
  email varchar(254) not null unique,
  seat integer,
  code varchar(10),
  badge varchar(20) not null,
  locker varchar(20),
  -- On the last column, unique within the one before it.
  constraint members_team_name_key unique (team_id, name),
  -- The last column has a constraint already, so on the one before it.
  constraint members_seat_email_key unique (seat, email),
  -- With no column that may be null, NULLS NOT DISTINCT says nothing more.
  constraint members_badge_key unique nulls not distinct (badge),
  -- The same rule, asked at the end of a transaction.
  constraint members_locker_key unique (locker) deferrable initially deferred,
  -- The key and something else: the key holds it already.
  constraint members_id_team_key unique (id, team_id)
);

-- The same columns as a constraint above, the other way round.
create unique index members_name_team on members (name, team_id);
-- An order, an operator class and a built-in collation that compare the same
-- values equal, and a column that is only carried along.
create unique index members_code on members (code collate "C" text_pattern_ops desc nulls last) include (seat);

-- None of these is.
create table accounts (
  id uuid primary key default gen_random_uuid(),
  nickname varchar(40),
  email varchar(254) not null,
  login citext not null unique,
  alias varchar(40) collate no_case unique,
  phone varchar(20),
  labels text[] unique,
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  constraint accounts_nickname_key unique nulls not distinct (nickname),
  constraint accounts_phone_created_key unique (phone, created_at)
);

create unique index accounts_email on accounts (lower(email));
create unique index accounts_open_phone on accounts (phone) where is_open;

-- Three columns and four rules: the last has no column left.
create table shifts (
  id uuid primary key default gen_random_uuid(),
  room integer not null,
  starts_on date not null,
  slot integer not null,
  constraint shifts_a unique (room, slot),
  constraint shifts_b unique (room, starts_on),
  constraint shifts_c unique (slot, room, starts_on),
  constraint shifts_d unique (starts_on, slot)
);

-- Text with no bound, or with one an index entry does not fit.
create table articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  heading varchar(2000) not null,
  locale varchar(5) not null,
  unique (locale, heading)
);
