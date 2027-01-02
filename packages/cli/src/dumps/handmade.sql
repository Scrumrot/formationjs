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
-- Name: inventory; Type: SCHEMA; Schema: -; Owner: postgres
--

CREATE SCHEMA inventory;


ALTER SCHEMA inventory OWNER TO postgres;

--
-- Name: email_address; Type: DOMAIN; Schema: public; Owner: postgres
--

CREATE DOMAIN public.email_address AS text
	CONSTRAINT email_address_check CHECK ((VALUE ~ '^[^@]+@[^@]+$'::text));


ALTER DOMAIN public.email_address OWNER TO postgres;

--
-- Name: ticket_state; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.ticket_state AS ENUM (
    'open',
    'pending',
    'closed'
);


ALTER TYPE public.ticket_state OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: bins; Type: TABLE; Schema: inventory; Owner: postgres
--

CREATE TABLE inventory.bins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    aisle smallint NOT NULL,
    label text,
    CONSTRAINT bins_aisle_check CHECK ((aisle >= 1))
);


ALTER TABLE inventory.bins OWNER TO postgres;

--
-- Name: ../../escape; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public."../../escape" (
    id uuid NOT NULL,
    "../name" text
);


ALTER TABLE public."../../escape" OWNER TO postgres;

--
-- Name: Order Archive; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public."Order Archive" (
    "Id" uuid NOT NULL,
    "Archived At" timestamp with time zone NOT NULL
);


ALTER TABLE public."Order Archive" OWNER TO postgres;

--
-- Name: customers; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.customers (
    id integer NOT NULL,
    email public.email_address NOT NULL,
    full_name character varying(120) NOT NULL,
    phone text,
    website text,
    password_hash text NOT NULL,
    notes text,
    signed_up_at timestamp without time zone DEFAULT now(),
    is_active boolean DEFAULT true NOT NULL,
    credit numeric(10,2),
    tags text[],
    preferences jsonb,
    last_seen inet,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customers_credit_check CHECK ((credit >= (0)::numeric)),
    CONSTRAINT customers_full_name_check CHECK ((char_length((full_name)::text) >= 2))
);


ALTER TABLE public.customers OWNER TO postgres;

--
-- Name: TABLE customers; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON TABLE public.customers IS 'Everyone who has ever ordered.';


--
-- Name: COLUMN customers.full_name; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.customers.full_name IS 'As they wrote it, with no splitting into parts.';


--
-- Name: active_customers; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.active_customers AS
 SELECT id,
    full_name
   FROM public.customers
  WHERE is_active;


ALTER VIEW public.active_customers OWNER TO postgres;

--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.audit_log (
    at timestamp with time zone DEFAULT now() NOT NULL,
    what text NOT NULL
);


ALTER TABLE public.audit_log OWNER TO postgres;

--
-- Name: countries; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.countries (
    code character(2) NOT NULL,
    name text NOT NULL,
    population bigint,
    CONSTRAINT countries_population_check CHECK ((population >= 0))
);


ALTER TABLE public.countries OWNER TO postgres;

--
-- Name: customers_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.customers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customers_id_seq OWNER TO postgres;

--
-- Name: customers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.customers_id_seq OWNED BY public.customers.id;


--
-- Name: employees; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.employees (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    manager_id uuid,
    "Display Name" text NOT NULL,
    "nickName" text,
    hired_on date
);


ALTER TABLE public.employees OWNER TO postgres;

--
-- Name: events; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.events (
    id bigint NOT NULL,
    at date NOT NULL,
    name text
)
PARTITION BY RANGE (at);


ALTER TABLE public.events OWNER TO postgres;

--
-- Name: events_2026; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.events_2026 (
    id bigint CONSTRAINT events_id_not_null NOT NULL,
    at date CONSTRAINT events_at_not_null NOT NULL,
    name text
);


ALTER TABLE public.events_2026 OWNER TO postgres;

--
-- Name: order_lines; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.order_lines (
    order_id bigint NOT NULL,
    line_no integer NOT NULL,
    sku text NOT NULL
);


ALTER TABLE public.order_lines OWNER TO postgres;

--
-- Name: orders; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.orders (
    id bigint NOT NULL,
    customer_id integer NOT NULL,
    state public.ticket_state DEFAULT 'open'::public.ticket_state NOT NULL,
    quantity integer NOT NULL,
    priority text DEFAULT 'normal'::text NOT NULL,
    code character varying(8),
    weight real,
    placed_on date DEFAULT CURRENT_DATE NOT NULL,
    shipped_at timestamp with time zone,
    ratio double precision,
    odd integer,
    receipt bytea,
    CONSTRAINT orders_code_check CHECK (((code)::text ~ '^[A-Z]+$'::text)),
    CONSTRAINT orders_odd_check CHECK (((odd % 2) = 1)),
    CONSTRAINT orders_priority_check CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text]))),
    CONSTRAINT orders_quantity_check CHECK (((quantity > 0) AND (quantity <= 1000))),
    CONSTRAINT orders_ratio_check CHECK (((ratio >= (0)::double precision) AND (ratio <= (1)::double precision))),
    CONSTRAINT orders_weight_check CHECK ((weight > (0.5)::double precision))
);


ALTER TABLE public.orders OWNER TO postgres;

--
-- Name: orders_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.orders ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: people; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.people (
    id uuid NOT NULL,
    name text NOT NULL
);


ALTER TABLE public.people OWNER TO postgres;

--
-- Name: shipments; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.shipments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    country_name text,
    order_id bigint,
    label character varying
);


ALTER TABLE public.shipments OWNER TO postgres;

--
-- Name: statuses; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.statuses (
    code integer NOT NULL,
    label text NOT NULL
);


ALTER TABLE public.statuses OWNER TO postgres;

--
-- Name: vip_customers; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vip_customers (
    tier integer NOT NULL
)
INHERITS (public.customers);


ALTER TABLE public.vip_customers OWNER TO postgres;

--
-- Name: events_2026; Type: TABLE ATTACH; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.events ATTACH PARTITION public.events_2026 FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');


--
-- Name: customers id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.customers ALTER COLUMN id SET DEFAULT nextval('public.customers_id_seq'::regclass);


--
-- Name: vip_customers id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vip_customers ALTER COLUMN id SET DEFAULT nextval('public.customers_id_seq'::regclass);


--
-- Name: vip_customers signed_up_at; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vip_customers ALTER COLUMN signed_up_at SET DEFAULT now();


--
-- Name: vip_customers is_active; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vip_customers ALTER COLUMN is_active SET DEFAULT true;


--
-- Name: vip_customers created_at; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vip_customers ALTER COLUMN created_at SET DEFAULT now();


--
-- Name: vip_customers updated_at; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vip_customers ALTER COLUMN updated_at SET DEFAULT now();


--
-- Name: bins bins_pkey; Type: CONSTRAINT; Schema: inventory; Owner: postgres
--

ALTER TABLE ONLY inventory.bins
    ADD CONSTRAINT bins_pkey PRIMARY KEY (id);


--
-- Name: ../../escape ../../escape_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public."../../escape"
    ADD CONSTRAINT "../../escape_pkey" PRIMARY KEY (id);


--
-- Name: Order Archive Order Archive_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public."Order Archive"
    ADD CONSTRAINT "Order Archive_pkey" PRIMARY KEY ("Id");


--
-- Name: countries countries_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.countries
    ADD CONSTRAINT countries_name_key UNIQUE (name);


--
-- Name: countries countries_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.countries
    ADD CONSTRAINT countries_pkey PRIMARY KEY (code);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- Name: employees employees_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_pkey PRIMARY KEY (id);


--
-- Name: order_lines order_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.order_lines
    ADD CONSTRAINT order_lines_pkey PRIMARY KEY (order_id, line_no);


--
-- Name: orders orders_customer_id_code_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_customer_id_code_key UNIQUE (customer_id, code);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: people people_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.people
    ADD CONSTRAINT people_pkey PRIMARY KEY (id);


--
-- Name: shipments shipments_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shipments
    ADD CONSTRAINT shipments_pkey PRIMARY KEY (id);


--
-- Name: statuses statuses_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.statuses
    ADD CONSTRAINT statuses_pkey PRIMARY KEY (code);


--
-- Name: bins_aisle; Type: INDEX; Schema: inventory; Owner: postgres
--

CREATE UNIQUE INDEX bins_aisle ON inventory.bins USING btree (aisle DESC) INCLUDE (label);


--
-- Name: customers_email; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX customers_email ON public.customers USING btree (email);


--
-- Name: orders_open_on; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX orders_open_on ON public.orders USING btree (customer_id, placed_on) WHERE (shipped_at IS NULL);


--
-- Name: employees employees_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: order_lines order_lines_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.order_lines
    ADD CONSTRAINT order_lines_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);


--
-- Name: orders orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: shipments shipments_country_name_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shipments
    ADD CONSTRAINT shipments_country_name_fkey FOREIGN KEY (country_name) REFERENCES public.countries(name);


--
-- Name: shipments shipments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shipments
    ADD CONSTRAINT shipments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);


--
-- PostgreSQL database dump complete
--

\unrestrict LwKfo8prCNN77PSHkYKAorYMej8MeArcKPVeR6NiI6qujCB2HncxN7Elyd5wZCD

