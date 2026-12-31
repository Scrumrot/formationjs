--liquibase formatted sql

--changeset formation:0001_create_orders splitStatements:false stripComments:false logicalFilePath:0001_create_orders.sql
-- Migration 0001: creates orders.
-- Written once from the difference between two versions of the schema, and
-- not regenerated. Read it before it runs: correct it here if it is wrong.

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
