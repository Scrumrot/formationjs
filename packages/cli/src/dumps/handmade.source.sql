-- The database behind handmade.sql, written the way a person's database is
-- written and not the way formation writes one: serial and identity keys,
-- varchar lengths, an enum type, a domain, arrays and jsonb, a view, a
-- partitioned table, an inherited one, quoted names, a composite key, a
-- foreign key that cascades and one that points at itself, and a table in
-- a schema of its own.
--
-- handmade.sql is what `pg_dump --schema-only` printed for it, as it printed
-- it. To make it again, load this into an empty database of a Postgres 18
-- and dump that: see the top of dump-schema.test.ts.

create schema inventory;

create type ticket_state as enum ('open', 'pending', 'closed');

create domain email_address as text check (value ~ '^[^@]+@[^@]+$');

create table customers (
  id serial primary key,
  email email_address not null,
  full_name varchar(120) not null check (char_length(full_name) >= 2),
  phone text,
  website text,
  password_hash text not null,
  notes text,
  signed_up_at timestamp without time zone default now(),
  is_active boolean not null default true,
  credit numeric(10, 2) check (credit >= 0),
  tags text[],
  preferences jsonb,
  last_seen inet,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table customers is 'Everyone who has ever ordered.';
comment on column customers.full_name is 'As they wrote it, with no splitting into parts.';

create table orders (
  id bigint generated always as identity primary key,
  customer_id integer not null references customers (id) on delete cascade,
  state ticket_state not null default 'open',
  quantity integer not null check (quantity > 0 and quantity <= 1000),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  code varchar(8) check (code ~ '^[A-Z]+$'),
  weight real check (weight > 0.5),
  placed_on date not null default current_date,
  shipped_at timestamptz,
  ratio double precision check (ratio between 0 and 1),
  odd integer check (odd % 2 = 1),
  receipt bytea
);

create table order_lines (
  order_id bigint not null references orders (id),
  line_no integer not null,
  sku text not null,
  primary key (order_id, line_no)
);

create table employees (
  id uuid primary key default gen_random_uuid(),
  manager_id uuid references employees (id) on delete set null,
  "Display Name" text not null,
  "nickName" text,
  hired_on date
);

create table countries (
  code char(2) primary key,
  name text not null unique,
  population bigint check (population >= 0)
);

create table shipments (
  id uuid primary key default gen_random_uuid(),
  country_name text references countries (name),
  order_id bigint references orders (id),
  label varchar
);

create table people (
  id uuid primary key,
  name text not null
);

create table statuses (
  code integer primary key,
  label text not null
);

create table "Order Archive" (
  "Id" uuid primary key,
  "Archived At" timestamptz not null
);

create table "../../escape" (
  id uuid primary key,
  "../name" text
);

create table audit_log (
  at timestamptz not null default now(),
  what text not null
);

create table events (
  id bigint not null,
  at date not null,
  name text
) partition by range (at);

create table events_2026 partition of events for values from ('2026-01-01') to ('2027-01-01');

create table vip_customers (
  tier integer not null
) inherits (customers);

create table inventory.bins (
  id uuid primary key default gen_random_uuid(),
  aisle smallint not null check (aisle >= 1),
  label text
);

create view active_customers as select id, full_name from customers where is_active;

create index customers_email on customers (email);

-- A unique constraint and two unique indexes, beside the one written on
-- countries.name: pg_dump writes a constraint as ALTER TABLE ... ADD, and an
-- index as a statement of its own.
alter table orders add unique (customer_id, code);

create unique index bins_aisle on inventory.bins (aisle desc) include (label);

create unique index orders_open_on on orders (customer_id, placed_on) where shipped_at is null;
