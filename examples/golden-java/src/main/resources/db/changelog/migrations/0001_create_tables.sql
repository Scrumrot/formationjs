--liquibase formatted sql

--changeset formation:0001_create_tables splitStatements:false stripComments:false logicalFilePath:0001_create_tables.sql
-- Migration 0001: creates badges, creates books, creates desks, creates devices, creates members, creates messages, creates notes, creates notices, creates oddities, creates orders, creates products, creates reactions, creates seats, creates shelves, creates tags, creates teams, creates threads, creates tokens, creates visits.
-- Written once from the difference between two versions of the schema, and
-- not regenerated. Read it before it runs: correct it here if it is wrong.

create table "badges" (
  "code" text primary key
    constraint "badges_code_min_length" check (char_length("code") >= 1),
  "colour" text
);

create table "books" (
  "id" bigint generated always as identity primary key,
  "title" text not null
    constraint "books_title_min_length" check (char_length("title") >= 1),
  "isbn" text not null,
  "pages" bigint
    constraint "books_pages_min" check ("pages" >= 1),
  "shelf" jsonb
);

create table "desks" (
  "number" bigint primary key
    constraint "desks_number_min" check ("number" >= 1),
  "floor" bigint
);

create table "devices" (
  "id" uuid primary key,
  "name" text not null
    constraint "devices_name_min_length" check (char_length("name") >= 1),
  "reading" jsonb not null,
  "frequency" bigint
    constraint "devices_frequency_in" check ("frequency" in (868000000, 2400000000)),
  "interval" bigint
    constraint "devices_interval_min" check ("interval" >= 5),
  "paired_with" uuid,
  "seen_at" timestamptz
);

create table "members" (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null
    constraint "members_name_min_length" check (char_length("name") >= 1),
  "team_id" uuid not null,
  "mentor_id" uuid,
  "badge_code" text,
  "desk_number" bigint
);

create table "messages" (
  "id" uuid primary key default gen_random_uuid(),
  "thread_id" uuid not null,
  "body" text not null
    constraint "messages_body_min_length" check (char_length("body") >= 1),
  "author" text not null,
  "created_at" timestamptz not null default now()
);

create table "notes" (
  "id" uuid primary key default gen_random_uuid(),
  "text" text not null
    constraint "notes_text_min_length" check (char_length("text") >= 1),
  "editors" text[] not null
    constraint "notes_editors_max_items" check (cardinality("editors") <= 20),
  "author" text not null
);

create table "notices" (
  "id" uuid primary key default gen_random_uuid(),
  "title" text not null
    constraint "notices_title_min_length" check (char_length("title") >= 1),
  "weight" bigint not null
    constraint "notices_weight_min" check ("weight" >= 0)
);

create table "oddities" (
  "id" uuid primary key default gen_random_uuid(),
  "type" text not null
    constraint "oddities_type_in" check ("type" in ('in-progress', 'in_progress', 'done')),
  "path" text not null
    constraint "oddities_path_max_length" check (char_length("path") <= 5),
  "value" bigint,
  "pair" text,
  "issues" text[],
  "fields" jsonb,
  "ratio" double precision not null
    constraint "oddities_ratio_min" check ("ratio" > 0)
    constraint "oddities_ratio_max" check ("ratio" < 1),
  "level" double precision not null
    constraint "oddities_level_in" check ("level" in (0.5, 1, 1.5)),
  "mixed" jsonb,
  "codes" text[] not null
    constraint "oddities_codes_max_items" check (cardinality("codes") <= 3),
  "matrix" jsonb not null,
  "maybe" uuid,
  "others" uuid[],
  "flag" boolean not null,
  "rank" bigint,
  "mode" text default 'fast'
    constraint "oddities_mode_in" check ("mode" in ('fast', 'slow')),
  "retries" bigint default 3,
  "label" text default 'none',
  "weight" double precision default 1.5,
  "active" boolean default true,
  "status" text default 'new'
    constraint "oddities_status_in" check ("status" in ('new', 'seen')),
  "audit" text,
  "created_on" date default (now() at time zone 'UTC')::date,
  "modified_at" timestamptz not null default now(),
  "value_from" jsonb,
  "wish" text
    constraint "oddities_wish_in" check ("wish" in (E'می\u200Cخواهم', E'रक्\u200Dत', '대기', E'co\u00ADoperate')),
  "sign" text
    constraint "oddities_sign_in" check ("sign" in (E'می\u200Cخواهم', E'रक्\u200Dत', '대기', E'co\u00ADoperate', E'❤\uFE0F', '	')),
  "letters" text
);

create table "orders" (
  "id" uuid primary key default gen_random_uuid(),
  "customer" jsonb not null,
  "currency" text not null default 'USD'
    constraint "orders_currency_in" check ("currency" in ('USD', 'EUR', 'GBP')),
  "priority" integer
    constraint "orders_priority_in" check ("priority" in (1, 2, 3)),
  "placed_at" timestamptz not null,
  "deliver_by" date,
  "express" boolean not null default false,
  "discount" double precision
    constraint "orders_discount_min" check ("discount" > 0)
    constraint "orders_discount_max" check ("discount" <= 100),
  "notes" text
    constraint "orders_notes_max_length" check (char_length("notes") <= 1000),
  "reference" text
    constraint "orders_reference_max_length" check (char_length("reference") <= 40),
  "lines" jsonb not null
    constraint "orders_lines_min_items" check (jsonb_array_length("lines") >= 1),
  "metadata" jsonb
);

create table "products" (
  "sku" text primary key
    constraint "products_sku_min_length" check (char_length("sku") >= 3)
    constraint "products_sku_max_length" check (char_length("sku") <= 32),
  "name" text not null
    constraint "products_name_min_length" check (char_length("name") >= 1)
    constraint "products_name_max_length" check (char_length("name") <= 120),
  "price" double precision not null
    constraint "products_price_min" check ("price" >= 0),
  "stock" integer default 0
    constraint "products_stock_min" check ("stock" >= 0)
    constraint "products_stock_max" check ("stock" <= 100000),
  "status" text not null default 'draft'
    constraint "products_status_in" check ("status" in ('draft', 'live', 'retired')),
  "tags" text[] not null
    constraint "products_tags_max_items" check (cardinality("tags") <= 5),
  "released_on" date,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now()
);

create table "reactions" (
  "id" uuid primary key default gen_random_uuid(),
  "message_id" uuid not null,
  "mark" text not null
    constraint "reactions_mark_in" check ("mark" in ('yes', 'no')),
  "author" text not null
);

create table "seats" (
  "number" bigint primary key,
  "label" text
);

create table "shelves" (
  "code" text primary key
    constraint "shelves_code_min_length" check (char_length("code") >= 1)
    constraint "shelves_code_max_length" check (char_length("code") <= 40),
  "keepers" text[] not null
    constraint "shelves_keepers_max_items" check (cardinality("keepers") <= 20),
  "owner" text not null
);

create table "tags" (
  "slug" text primary key,
  "名前" text,
  "display_name_d0016656" text,
  "display_name_81564add" text
);

create table "teams" (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null
    constraint "teams_name_min_length" check (char_length("name") >= 1)
);

create table "threads" (
  "id" uuid primary key default gen_random_uuid(),
  "subject" text not null
    constraint "threads_subject_min_length" check (char_length("subject") >= 1),
  "members" text[] not null
    constraint "threads_members_max_items" check (cardinality("members") <= 20),
  "owner" text not null
);

create table "tokens" (
  "id" uuid primary key default gen_random_uuid()
);

create table "visits" (
  "id" bigint generated always as identity primary key,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now()
);

create index "members_team_id_idx" on "members" ("team_id");

create index "members_mentor_id_idx" on "members" ("mentor_id");

create index "members_badge_code_idx" on "members" ("badge_code");

create index "members_desk_number_idx" on "members" ("desk_number");

alter table "members" add constraint "members_team_id_fkey" foreign key ("team_id") references "teams" ("id") on delete restrict;

alter table "members" add constraint "members_mentor_id_fkey" foreign key ("mentor_id") references "members" ("id") on delete restrict;

alter table "members" add constraint "members_badge_code_fkey" foreign key ("badge_code") references "badges" ("code") on delete restrict;

alter table "members" add constraint "members_desk_number_fkey" foreign key ("desk_number") references "desks" ("number") on delete restrict;

create index "messages_thread_id_idx" on "messages" ("thread_id");

alter table "messages" add constraint "messages_thread_id_fkey" foreign key ("thread_id") references "threads" ("id") on delete restrict;

create index "reactions_message_id_idx" on "reactions" ("message_id");

alter table "reactions" add constraint "reactions_message_id_fkey" foreign key ("message_id") references "messages" ("id") on delete restrict;
