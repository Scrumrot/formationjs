--liquibase formatted sql

--changeset formation:0001_create_tables splitStatements:false stripComments:false logicalFilePath:0001_create_tables.sql
-- Migration 0001: creates badges, creates desks, creates members, creates teams.
-- Written once from the difference between two versions of the schema, and
-- not regenerated. Read it before it runs: correct it here if it is wrong.

create table "badges" (
  "code" text primary key
    constraint "badges_code_min_length" check (char_length("code") >= 1),
  "colour" text
);

create table "desks" (
  "number" bigint primary key
    constraint "desks_number_min" check ("number" >= 1),
  "floor" bigint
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

create table "teams" (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null
    constraint "teams_name_min_length" check (char_length("name") >= 1)
);

create index "members_team_id_idx" on "members" ("team_id");

create index "members_mentor_id_idx" on "members" ("mentor_id");

create index "members_badge_code_idx" on "members" ("badge_code");

create index "members_desk_number_idx" on "members" ("desk_number");

alter table "members" add constraint "members_team_id_fkey" foreign key ("team_id") references "teams" ("id") on delete restrict;

alter table "members" add constraint "members_mentor_id_fkey" foreign key ("mentor_id") references "members" ("id") on delete restrict;

alter table "members" add constraint "members_badge_code_fkey" foreign key ("badge_code") references "badges" ("code") on delete restrict;

alter table "members" add constraint "members_desk_number_fkey" foreign key ("desk_number") references "desks" ("number") on delete restrict;
