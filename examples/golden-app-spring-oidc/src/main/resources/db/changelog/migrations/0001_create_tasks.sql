--liquibase formatted sql

--changeset formation:0001_create_tasks splitStatements:false stripComments:false logicalFilePath:0001_create_tasks.sql
-- Migration 0001: creates tasks.
-- Written once from the difference between two versions of the schema, and
-- not regenerated. Read it before it runs: correct it here if it is wrong.

create table "tasks" (
  "id" uuid primary key default gen_random_uuid(),
  "title" text not null
    constraint "tasks_title_min_length" check (char_length("title") >= 1)
    constraint "tasks_title_max_length" check (char_length("title") <= 200),
  "notes" text
    constraint "tasks_notes_max_length" check (char_length("notes") <= 2000),
  "done" boolean default false,
  "priority" text default 'normal'
    constraint "tasks_priority_in" check ("priority" in ('low', 'normal', 'high')),
  "due_on" date,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now()
);
