--
-- PostgreSQL database dump
--

\restrict BHyeKR2GC8Cy9AgHzVAYhfMivKy52rP8NPzERM8qNg8vDNZvgsZGnB8mAoV1Zyy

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

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: books; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.books (
    id bigint NOT NULL,
    title text NOT NULL,
    isbn text NOT NULL,
    pages bigint,
    shelf jsonb,
    CONSTRAINT books_pages_min CHECK ((pages >= 1)),
    CONSTRAINT books_title_min_length CHECK ((char_length(title) >= 1))
);


ALTER TABLE public.books OWNER TO postgres;

--
-- Name: books_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.books ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.books_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: categories; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    children jsonb NOT NULL,
    CONSTRAINT categories_name_min_length CHECK ((char_length(name) >= 1))
);


ALTER TABLE public.categories OWNER TO postgres;

--
-- Name: customers; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    billing jsonb NOT NULL,
    shipping jsonb,
    CONSTRAINT customers_name_min_length CHECK ((char_length(name) >= 1))
);


ALTER TABLE public.customers OWNER TO postgres;

--
-- Name: devices; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.devices (
    id uuid NOT NULL,
    name text NOT NULL,
    reading jsonb NOT NULL,
    frequency bigint,
    "interval" bigint,
    paired_with uuid,
    seen_at timestamp with time zone,
    CONSTRAINT devices_frequency_in CHECK ((frequency = ANY (ARRAY[(868000000)::bigint, '2400000000'::bigint]))),
    CONSTRAINT devices_interval_min CHECK (("interval" >= 5)),
    CONSTRAINT devices_name_min_length CHECK ((char_length(name) >= 1))
);


ALTER TABLE public.devices OWNER TO postgres;

--
-- Name: meetings; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.meetings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    remind_at timestamp with time zone,
    online boolean DEFAULT false NOT NULL,
    room text,
    status text DEFAULT 'scheduled'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT meetings_status_in CHECK ((status = ANY (ARRAY['scheduled'::text, 'cancelled'::text]))),
    CONSTRAINT meetings_title_min_length CHECK ((char_length(title) >= 1))
);


ALTER TABLE public.meetings OWNER TO postgres;

--
-- Name: orders; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer jsonb NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    priority integer,
    placed_at timestamp with time zone NOT NULL,
    deliver_by date,
    express boolean DEFAULT false NOT NULL,
    discount double precision,
    notes text,
    reference text,
    lines jsonb NOT NULL,
    metadata jsonb,
    CONSTRAINT orders_currency_in CHECK ((currency = ANY (ARRAY['USD'::text, 'EUR'::text, 'GBP'::text]))),
    CONSTRAINT orders_discount_max CHECK ((discount <= (100)::double precision)),
    CONSTRAINT orders_discount_min CHECK ((discount > (0)::double precision)),
    CONSTRAINT orders_lines_min_items CHECK ((jsonb_array_length(lines) >= 1)),
    CONSTRAINT orders_notes_max_length CHECK ((char_length(notes) <= 1000)),
    CONSTRAINT orders_priority_in CHECK ((priority = ANY (ARRAY[1, 2, 3]))),
    CONSTRAINT orders_reference_max_length CHECK ((char_length(reference) <= 40))
);


ALTER TABLE public.orders OWNER TO postgres;

--
-- Name: products; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.products (
    sku text NOT NULL,
    name text NOT NULL,
    price double precision NOT NULL,
    stock integer DEFAULT 0,
    status text DEFAULT 'draft'::text NOT NULL,
    tags text[] NOT NULL,
    released_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT products_name_max_length CHECK ((char_length(name) <= 120)),
    CONSTRAINT products_name_min_length CHECK ((char_length(name) >= 1)),
    CONSTRAINT products_price_min CHECK ((price >= (0)::double precision)),
    CONSTRAINT products_sku_max_length CHECK ((char_length(sku) <= 32)),
    CONSTRAINT products_sku_min_length CHECK ((char_length(sku) >= 3)),
    CONSTRAINT products_status_in CHECK ((status = ANY (ARRAY['draft'::text, 'live'::text, 'retired'::text]))),
    CONSTRAINT products_stock_max CHECK ((stock <= 100000)),
    CONSTRAINT products_stock_min CHECK ((stock >= 0)),
    CONSTRAINT products_tags_max_items CHECK ((cardinality(tags) <= 5))
);


ALTER TABLE public.products OWNER TO postgres;

--
-- Name: seats; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.seats (
    number bigint NOT NULL,
    label text
);


ALTER TABLE public.seats OWNER TO postgres;

--
-- Name: tags; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tags (
    slug text NOT NULL,
    "名前" text,
    display_name_d0016656 text,
    display_name_81564add text
);


ALTER TABLE public.tags OWNER TO postgres;

--
-- Name: tickets; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tickets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subject text NOT NULL,
    body text,
    priority text NOT NULL,
    email text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tickets_body_max_length CHECK ((char_length(body) <= 2000)),
    CONSTRAINT tickets_priority_in CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'urgent'::text]))),
    CONSTRAINT tickets_status_in CHECK ((status = ANY (ARRAY['open'::text, 'pending'::text, 'closed'::text]))),
    CONSTRAINT tickets_subject_min_length CHECK ((char_length(subject) >= 3))
);


ALTER TABLE public.tickets OWNER TO postgres;

--
-- Name: books books_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.books
    ADD CONSTRAINT books_pkey PRIMARY KEY (id);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- Name: devices devices_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);


--
-- Name: meetings meetings_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_pkey PRIMARY KEY (id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (sku);


--
-- Name: seats seats_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.seats
    ADD CONSTRAINT seats_pkey PRIMARY KEY (number);


--
-- Name: tags tags_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tags
    ADD CONSTRAINT tags_pkey PRIMARY KEY (slug);


--
-- Name: tickets tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT tickets_pkey PRIMARY KEY (id);


--
-- PostgreSQL database dump complete
--

\unrestrict BHyeKR2GC8Cy9AgHzVAYhfMivKy52rP8NPzERM8qNg8vDNZvgsZGnB8mAoV1Zyy

