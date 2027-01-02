--liquibase formatted sql

--changeset formation:0001_create_tables splitStatements:false stripComments:false logicalFilePath:0001_create_tables.sql
-- Migration 0001: creates notes, creates shelves.
-- Written once from the difference between two versions of the schema, and
-- not regenerated. Read it before it runs: correct it here if it is wrong.

create table "notes" (
  "id" uuid primary key default gen_random_uuid(),
  "text" text not null
    constraint "notes_text_min_length" check (char_length("text") >= 1),
  "editors" text[] not null
    constraint "notes_editors_max_items" check (cardinality("editors") <= 20),
  "author" text not null
);

create table "shelves" (
  "code" text primary key
    constraint "shelves_code_min_length" check (char_length("code") >= 1)
    constraint "shelves_code_max_length" check (char_length("code") <= 40),
  "keepers" text[] not null
    constraint "shelves_keepers_max_items" check (cardinality("keepers") <= 20),
  "owner" text not null
);
