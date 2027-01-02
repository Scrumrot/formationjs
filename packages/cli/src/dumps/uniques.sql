--
-- PostgreSQL database dump
--

\restrict LwKfo8prCNN77PSHkYKAorYMej8MeArcKPVeR6NiI6qujCB2HncxN7Elyd5wZCD

-- Dumped from database version 18.7 (Debian 18.7-1.pgdg13+5)
-- Dumped by pg_dump version 18.7 (Debian 18.7-1.pgdg13+5)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: no_case; Type: COLLATION; Schema: public; Owner: postgres
--

CREATE COLLATION public.no_case (provider = icu, deterministic = false, locale = 'und-u-ks-level2');


ALTER COLLATION public.no_case OWNER TO postgres;

--
-- Name: citext; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;


--
-- Name: EXTENSION citext; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION citext IS 'data type for case-insensitive character strings';


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: accounts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nickname character varying(40),
    email character varying(254) NOT NULL,
    login public.citext NOT NULL,
    alias character varying(40) COLLATE public.no_case,
    phone character varying(20),
    labels text[],
    is_open boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.accounts OWNER TO postgres;

--
-- Name: articles; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.articles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    heading character varying(2000) NOT NULL,
    locale character varying(5) NOT NULL
);


ALTER TABLE public.articles OWNER TO postgres;

--
-- Name: members; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    email character varying(254) NOT NULL,
    seat integer,
    code character varying(10),
    badge character varying(20) NOT NULL,
    locker character varying(20)
);


ALTER TABLE public.members OWNER TO postgres;

--
-- Name: shifts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.shifts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    room integer NOT NULL,
    starts_on date NOT NULL,
    slot integer NOT NULL
);


ALTER TABLE public.shifts OWNER TO postgres;

--
-- Name: teams; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.teams (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug character varying(60) NOT NULL
);


ALTER TABLE public.teams OWNER TO postgres;

--
-- Name: accounts accounts_alias_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_alias_key UNIQUE (alias);


--
-- Name: accounts accounts_labels_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_labels_key UNIQUE (labels);


--
-- Name: accounts accounts_login_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_login_key UNIQUE (login);


--
-- Name: accounts accounts_nickname_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_nickname_key UNIQUE NULLS NOT DISTINCT (nickname);


--
-- Name: accounts accounts_phone_created_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_phone_created_key UNIQUE (phone, created_at);


--
-- Name: accounts accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);


--
-- Name: articles articles_locale_heading_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.articles
    ADD CONSTRAINT articles_locale_heading_key UNIQUE (locale, heading);


--
-- Name: articles articles_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.articles
    ADD CONSTRAINT articles_pkey PRIMARY KEY (id);


--
-- Name: articles articles_slug_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.articles
    ADD CONSTRAINT articles_slug_key UNIQUE (slug);


--
-- Name: members members_badge_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_badge_key UNIQUE NULLS NOT DISTINCT (badge);


--
-- Name: members members_email_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_email_key UNIQUE (email);


--
-- Name: members members_id_team_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_id_team_key UNIQUE (id, team_id);


--
-- Name: members members_locker_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_locker_key UNIQUE (locker) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: members members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_pkey PRIMARY KEY (id);


--
-- Name: members members_seat_email_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_seat_email_key UNIQUE (seat, email);


--
-- Name: members members_team_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_team_name_key UNIQUE (team_id, name);


--
-- Name: shifts shifts_a; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shifts
    ADD CONSTRAINT shifts_a UNIQUE (room, slot);


--
-- Name: shifts shifts_b; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shifts
    ADD CONSTRAINT shifts_b UNIQUE (room, starts_on);


--
-- Name: shifts shifts_c; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shifts
    ADD CONSTRAINT shifts_c UNIQUE (slot, room, starts_on);


--
-- Name: shifts shifts_d; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shifts
    ADD CONSTRAINT shifts_d UNIQUE (starts_on, slot);


--
-- Name: shifts shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shifts
    ADD CONSTRAINT shifts_pkey PRIMARY KEY (id);


--
-- Name: teams teams_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_pkey PRIMARY KEY (id);


--
-- Name: teams teams_slug_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_slug_key UNIQUE (slug);


--
-- Name: accounts_email; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX accounts_email ON public.accounts USING btree (lower((email)::text));


--
-- Name: accounts_open_phone; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX accounts_open_phone ON public.accounts USING btree (phone) WHERE is_open;


--
-- Name: members_code; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX members_code ON public.members USING btree (code COLLATE "C" text_pattern_ops DESC NULLS LAST) INCLUDE (seat);


--
-- Name: members_name_team; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX members_name_team ON public.members USING btree (name, team_id);


--
-- Name: members members_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id);


--
-- PostgreSQL database dump complete
--

\unrestrict LwKfo8prCNN77PSHkYKAorYMej8MeArcKPVeR6NiI6qujCB2HncxN7Elyd5wZCD

