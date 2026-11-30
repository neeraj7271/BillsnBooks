--
-- PostgreSQL database dump
--


-- Dumped from database version 16.15 (Homebrew)
-- Dumped by pg_dump version 16.15 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

-- *not* creating schema, since initdb creates it


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--



--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--



--
-- Name: setting_scope_enum; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.setting_scope_enum AS ENUM (
    'PLATFORM',
    'TENANT',
    'COMPANY',
    'BRANCH',
    'DOC_TYPE',
    'USER'
);


--
-- Name: auth_email_exists(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.auth_email_exists(p_email text) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
        SELECT EXISTS(SELECT 1 FROM users WHERE email = lower(p_email));
      $$;


--
-- Name: auth_find_invite_by_token(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.auth_find_invite_by_token(p_token text) RETURNS TABLE(id uuid, "tenantId" uuid, email character varying, name character varying, "invitedRole" character varying, "permissionRoleId" uuid, status character varying, "expiresAt" timestamp with time zone, "firmName" character varying)
    LANGUAGE sql SECURITY DEFINER
    AS $$
        SELECT i.id, i.tenant_id AS "tenantId", i.email, i.name, i.invited_role AS "invitedRole",
               i.permission_role_id AS "permissionRoleId", i.status, i.expires_at AS "expiresAt",
               t.name AS "firmName"
        FROM team_invitations i
        JOIN tenants t ON t.id = i.tenant_id
        WHERE i.token = p_token
        LIMIT 1;
      $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    email character varying(255) NOT NULL,
    password_hash character varying(255) NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    phone_encrypted text,
    role character varying(50) DEFAULT 'STAFF_ACCOUNTANT'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    refresh_token_hash character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    weekly_capacity_hours integer DEFAULT 40 NOT NULL,
    hourly_cost_rate numeric(10,2) DEFAULT 500 NOT NULL,
    user_kind character varying(30) DEFAULT 'FIRM_COLLEAGUE'::character varying NOT NULL,
    client_id uuid,
    permission_role_id uuid,
    job_role_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    last_active_at timestamp with time zone
);

ALTER TABLE ONLY public.users FORCE ROW LEVEL SECURITY;


--
-- Name: auth_find_user_by_email(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.auth_find_user_by_email(p_email text) RETURNS SETOF public.users
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
        SELECT * FROM users WHERE email = lower(p_email) LIMIT 1;
      $$;


--
-- Name: auth_find_user_by_id(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.auth_find_user_by_id(p_id uuid) RETURNS SETOF public.users
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
        SELECT * FROM users WHERE id = p_id LIMIT 1;
      $$;


--
-- Name: report_shares; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.report_shares (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    report_key character varying(64) NOT NULL,
    report_title character varying(255) NOT NULL,
    filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    format character varying(16) DEFAULT 'PDF'::character varying NOT NULL,
    token character varying(128) NOT NULL,
    recipient_email character varying(255),
    recipient_phone character varying(50),
    share_channel character varying(32) DEFAULT 'LINK'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    download_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.report_shares FORCE ROW LEVEL SECURITY;


--
-- Name: resolve_shared_report_by_token(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_shared_report_by_token(p_token text) RETURNS SETOF public.report_shares
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
        SELECT * FROM report_shares WHERE token = p_token LIMIT 1;
      $$;


--
-- Name: trg_audit_logs_append_only(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_audit_logs_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only; % is not permitted', TG_OP;
      END;
      $$;


--
-- Name: trg_check_ledger_group_nature(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_check_ledger_group_nature() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE
        v_parent_nature VARCHAR(50);
      BEGIN
        IF NEW.parent_group_id IS NOT NULL THEN
          SELECT nature INTO v_parent_nature FROM ledger_groups WHERE id = NEW.parent_group_id;
          IF v_parent_nature IS NOT NULL AND NEW.nature <> v_parent_nature THEN
            RAISE EXCEPTION 'Child ledger group nature (%) must match parent group nature (%)', NEW.nature, v_parent_nature;
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$;


--
-- Name: trg_check_period_lock(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_check_period_lock() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE
        v_locked BOOLEAN;
      BEGIN
        SELECT is_locked INTO v_locked
        FROM accounting_periods
        WHERE company_id = NEW.company_id
          AND NEW.voucher_date BETWEEN start_date AND end_date;

        IF v_locked IS TRUE THEN
          RAISE EXCEPTION 'Accounting period for date % is locked. Posting prohibited.', NEW.voucher_date;
        END IF;

        RETURN NEW;
      END;
      $$;


--
-- Name: trg_enforce_journal_entry_immutability(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_enforce_journal_entry_immutability() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE
        v_status VARCHAR(50);
      BEGIN
        SELECT status INTO v_status FROM vouchers WHERE id = OLD.voucher_id;
        IF v_status = 'POSTED' THEN
          RAISE EXCEPTION 'Journal entry % belongs to posted voucher % and cannot be altered or deleted.', OLD.id, OLD.voucher_id;
        END IF;
        RETURN NEW;
      END;
      $$;


--
-- Name: trg_enforce_posted_immutability(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_enforce_posted_immutability() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF OLD.status = 'POSTED' AND TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Posted voucher % cannot be deleted. Use reversal instead.', OLD.id;
        END IF;

        IF OLD.status = 'POSTED' AND TG_OP = 'UPDATE' THEN
          -- Allow status transition from POSTED to REVERSED only
          IF NEW.status = 'REVERSED' AND OLD.total_amount = NEW.total_amount THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'Posted voucher % is immutable and cannot be updated.', OLD.id;
        END IF;

        RETURN NEW;
      END;
      $$;


--
-- Name: trg_protect_locked_ledger_groups(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_protect_locked_ledger_groups() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.is_locked = TRUE THEN
            RAISE EXCEPTION 'Cannot delete locked system ledger group: % (%)', OLD.name, OLD.system_key;
          END IF;
          -- Also prevent deletion if child groups or ledgers exist
          IF EXISTS (SELECT 1 FROM ledger_groups WHERE parent_group_id = OLD.id) THEN
            RAISE EXCEPTION 'Cannot delete ledger group % because it contains child groups', OLD.name;
          END IF;
          IF EXISTS (SELECT 1 FROM ledgers WHERE group_id = OLD.id) THEN
            RAISE EXCEPTION 'Cannot delete ledger group % because it contains ledgers', OLD.name;
          END IF;
          RETURN OLD;
        ELSIF TG_OP = 'UPDATE' THEN
          IF OLD.is_locked = TRUE THEN
            IF NEW.nature <> OLD.nature THEN
              RAISE EXCEPTION 'Cannot change nature of locked system ledger group: %', OLD.name;
            END IF;
            IF (OLD.parent_group_id IS NULL AND NEW.parent_group_id IS NOT NULL) OR
               (OLD.parent_group_id IS NOT NULL AND NEW.parent_group_id IS NULL) OR
               (OLD.parent_group_id <> NEW.parent_group_id) THEN
              RAISE EXCEPTION 'Cannot re-parent locked system ledger group: %', OLD.name;
            END IF;
          END IF;
          RETURN NEW;
        END IF;
        RETURN NEW;
      END;
      $$;


--
-- Name: trg_protect_locked_ledgers(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_protect_locked_ledgers() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.is_locked = TRUE THEN
            RAISE EXCEPTION 'Cannot delete locked system ledger: % (%)', OLD.name, OLD.system_key;
          END IF;
          IF EXISTS (SELECT 1 FROM journal_entries WHERE ledger_id = OLD.id) THEN
            RAISE EXCEPTION 'Cannot delete ledger % with existing journal entry postings. Deactivate instead.', OLD.name;
          END IF;
          RETURN OLD;
        ELSIF TG_OP = 'UPDATE' THEN
          IF OLD.is_locked = TRUE THEN
            IF NEW.group_id <> OLD.group_id THEN
              RAISE EXCEPTION 'Cannot change group of locked system ledger: %', OLD.name;
            END IF;
          END IF;
          RETURN NEW;
        END IF;
        RETURN NEW;
      END;
      $$;


--
-- Name: trg_verify_voucher_balance(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trg_verify_voucher_balance() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE
        v_diff NUMERIC(20,4);
        v_status VARCHAR(50);
      BEGIN
        -- Check if parent voucher is in POSTED status
        SELECT status INTO v_status FROM vouchers WHERE id = NEW.voucher_id;

        IF v_status = 'POSTED' THEN
          SELECT COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE -amount END), 0)
          INTO v_diff
          FROM journal_entries
          WHERE voucher_id = NEW.voucher_id;

          IF v_diff <> 0 THEN
            RAISE EXCEPTION 'Voucher % is unbalanced. Difference: %', NEW.voucher_id, v_diff;
          END IF;
        END IF;

        RETURN NEW;
      END;
      $$;


--
-- Name: accounting_periods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.accounting_periods (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    financial_year_id uuid NOT NULL,
    period_name character varying(50) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    is_locked boolean DEFAULT false NOT NULL,
    locked_at timestamp without time zone,
    locked_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.accounting_periods FORCE ROW LEVEL SECURITY;


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid,
    actor_id uuid,
    entity_type character varying(100) NOT NULL,
    entity_id uuid NOT NULL,
    action character varying(50) NOT NULL,
    payload_before jsonb,
    payload_after jsonb,
    record_hash character(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.audit_logs FORCE ROW LEVEL SECURITY;


--
-- Name: bank_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bank_accounts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    branch_id uuid,
    bank_name character varying(100) NOT NULL,
    account_number_encrypted text NOT NULL,
    ifsc_code character varying(11) NOT NULL,
    account_type character varying(50) DEFAULT 'CURRENT'::character varying NOT NULL,
    ledger_id uuid,
    opening_balance numeric(20,4) DEFAULT 0 NOT NULL,
    current_balance numeric(20,4) DEFAULT 0 NOT NULL,
    currency character varying(3) DEFAULT 'INR'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.bank_accounts FORCE ROW LEVEL SECURITY;


--
-- Name: bank_reconciliation_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bank_reconciliation_items (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    transaction_id uuid NOT NULL,
    voucher_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    match_type character varying(50) DEFAULT 'EXACT_1_TO_1'::character varying NOT NULL,
    allocated_amount numeric(20,4) NOT NULL,
    matched_at timestamp with time zone DEFAULT now() NOT NULL,
    matched_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.bank_reconciliation_items FORCE ROW LEVEL SECURITY;


--
-- Name: bank_statements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bank_statements (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    bank_account_id uuid NOT NULL,
    file_name character varying(255) NOT NULL,
    file_hash_sha256 character varying(64) NOT NULL,
    period_start date,
    period_end date,
    opening_balance numeric(20,4) DEFAULT 0 NOT NULL,
    closing_balance numeric(20,4) DEFAULT 0 NOT NULL,
    total_transactions integer DEFAULT 0 NOT NULL,
    status character varying(50) DEFAULT 'PARSED'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.bank_statements FORCE ROW LEVEL SECURITY;


--
-- Name: bank_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bank_transactions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    statement_id uuid NOT NULL,
    bank_account_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    transaction_date date NOT NULL,
    value_date date,
    narration text NOT NULL,
    debit_amount numeric(20,4) DEFAULT 0 NOT NULL,
    credit_amount numeric(20,4) DEFAULT 0 NOT NULL,
    balance_after numeric(20,4) DEFAULT 0 NOT NULL,
    reference_number character varying(100),
    payment_mode character varying(50) DEFAULT 'OTHER'::character varying NOT NULL,
    extracted_party_name character varying(255),
    match_status character varying(50) DEFAULT 'UNMATCHED'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.bank_transactions FORCE ROW LEVEL SECURITY;


--
-- Name: branches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branches (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    branch_name character varying(150) NOT NULL,
    gstin character varying(15),
    state_code character varying(2) NOT NULL,
    address_line1 character varying(255),
    pincode character varying(10),
    is_head_office boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.branches FORCE ROW LEVEL SECURITY;


--
-- Name: client_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_contacts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    role character varying(80) NOT NULL,
    email character varying(255),
    phone character varying(50),
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.client_contacts FORCE ROW LEVEL SECURITY;


--
-- Name: client_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_credentials (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    label character varying(120) NOT NULL,
    portal_type character varying(60) DEFAULT 'GST'::character varying NOT NULL,
    username character varying(255) NOT NULL,
    password_encrypted text NOT NULL,
    url character varying(500),
    notes text,
    last_updated_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.client_credentials FORCE ROW LEVEL SECURITY;


--
-- Name: client_document_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_document_requests (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    document_type character varying(50) DEFAULT 'BANK_STATEMENT'::character varying NOT NULL,
    period character varying(50) NOT NULL,
    status character varying(50) DEFAULT 'REQUESTED'::character varying NOT NULL,
    due_date date,
    file_url character varying(1024),
    file_name character varying(255),
    file_size_bytes bigint,
    rejection_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.client_document_requests FORCE ROW LEVEL SECURITY;


--
-- Name: client_job_role_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_job_role_assignments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    job_role_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.client_job_role_assignments FORCE ROW LEVEL SECURITY;


--
-- Name: client_services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_services (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    service_type_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date,
    fee_amount numeric(14,2),
    fee_type character varying(30) DEFAULT 'recurring'::character varying NOT NULL,
    assigned_staff_id uuid,
    custom_stages jsonb,
    custom_due_rule jsonb,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.client_services FORCE ROW LEVEL SECURITY;


--
-- Name: client_team_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_team_members (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    user_id uuid NOT NULL,
    job_role_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.client_team_members FORCE ROW LEVEL SECURITY;


--
-- Name: collection_reminders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collection_reminders (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    party_id uuid NOT NULL,
    channel character varying(32) DEFAULT 'WHATSAPP'::character varying NOT NULL,
    cadence character varying(64) NOT NULL,
    recipient character varying(255) NOT NULL,
    message_body text NOT NULL,
    status character varying(32) DEFAULT 'SENT'::character varying NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.collection_reminders FORCE ROW LEVEL SECURITY;


--
-- Name: companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.companies (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    legal_name character varying(255) NOT NULL,
    trade_name character varying(255),
    pan_encrypted text,
    default_currency character varying(3) DEFAULT 'INR'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    coa_seed_version character varying(20),
    coa_template character varying(50)
);

ALTER TABLE ONLY public.companies FORCE ROW LEVEL SECURITY;


--
-- Name: compliance_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tasks (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    category character varying(50) DEFAULT 'GST'::character varying NOT NULL,
    statutory_period character varying(50) NOT NULL,
    due_date date NOT NULL,
    status character varying(50) DEFAULT 'NOT_STARTED'::character varying NOT NULL,
    priority character varying(20) DEFAULT 'MEDIUM'::character varying NOT NULL,
    assigned_to_user_id uuid,
    reviewed_by_user_id uuid,
    filing_acknowledgment_number character varying(100),
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    service_type_id uuid
);

ALTER TABLE ONLY public.compliance_tasks FORCE ROW LEVEL SECURITY;


--
-- Name: document_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_files (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    folder_id uuid,
    request_id uuid,
    file_group_id uuid NOT NULL,
    storage_key character varying(1024) NOT NULL,
    file_name character varying(255) NOT NULL,
    mime_type character varying(150) NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 character(64) NOT NULL,
    uploaded_by_user_id uuid,
    uploaded_by_name character varying(255),
    version integer DEFAULT 1 NOT NULL,
    is_latest boolean DEFAULT true NOT NULL,
    is_deleted boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.document_files FORCE ROW LEVEL SECURITY;


--
-- Name: document_folders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_folders (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    parent_id uuid,
    name character varying(150) NOT NULL,
    is_system boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.document_folders FORCE ROW LEVEL SECURITY;


--
-- Name: document_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    document_type character varying(32) NOT NULL,
    document_id uuid NOT NULL,
    snapshot_data jsonb NOT NULL,
    sha256_hash character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.document_snapshots FORCE ROW LEVEL SECURITY;


--
-- Name: financial_years; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.financial_years (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    name character varying(50) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    is_closed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.financial_years FORCE ROW LEVEL SECURITY;


--
-- Name: firm_clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.firm_clients (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    client_code character varying(50) NOT NULL,
    primary_contact_name character varying(255) NOT NULL,
    primary_contact_email character varying(255) NOT NULL,
    primary_contact_phone character varying(50),
    engagement_type character varying(50) DEFAULT 'RETAINER'::character varying NOT NULL,
    service_tier character varying(50) DEFAULT 'STANDARD'::character varying NOT NULL,
    is_portal_enabled boolean DEFAULT true NOT NULL,
    health_status character varying(50) DEFAULT 'HEALTHY'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    entity_type character varying(50) DEFAULT 'Pvt Ltd'::character varying NOT NULL,
    incorporation_date date,
    cin character varying(30),
    tan character varying(20),
    aadhaar_masked character varying(20),
    registered_address text,
    gstins jsonb DEFAULT '[]'::jsonb NOT NULL,
    fy_preference character varying(20) DEFAULT 'APR_MAR'::character varying NOT NULL,
    is_vip boolean DEFAULT false NOT NULL,
    assigned_partner_id uuid,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    labels jsonb DEFAULT '[]'::jsonb NOT NULL
);

ALTER TABLE ONLY public.firm_clients FORCE ROW LEVEL SECURITY;


--
-- Name: gateway_settlements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gateway_settlements (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    settlement_id character varying(128) NOT NULL,
    provider character varying(32) DEFAULT 'RAZORPAY'::character varying NOT NULL,
    settlement_date date NOT NULL,
    gross_amount numeric(20,4) NOT NULL,
    fee_amount numeric(20,4) NOT NULL,
    tax_on_fee numeric(20,4) NOT NULL,
    net_credit_amount numeric(20,4) NOT NULL,
    bank_reference character varying(128),
    voucher_id uuid,
    status character varying(32) DEFAULT 'RECONCILED'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.gateway_settlements FORCE ROW LEVEL SECURITY;


--
-- Name: import_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.import_batches (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    branch_id uuid,
    file_name character varying(255) NOT NULL,
    file_hash_sha256 character varying(64) NOT NULL,
    file_size_bytes bigint NOT NULL,
    file_url text,
    import_type character varying(50) DEFAULT 'SALES_REGISTER'::character varying NOT NULL,
    column_mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(50) DEFAULT 'UPLOADED'::character varying NOT NULL,
    total_rows integer DEFAULT 0 NOT NULL,
    valid_rows integer DEFAULT 0 NOT NULL,
    blocked_rows integer DEFAULT 0 NOT NULL,
    clarification_rows integer DEFAULT 0 NOT NULL,
    detected_headers jsonb,
    sample_rows jsonb,
    created_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.import_batches FORCE ROW LEVEL SECURITY;


--
-- Name: import_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.import_rows (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    batch_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    row_index integer NOT NULL,
    raw_data jsonb NOT NULL,
    parsed_data jsonb NOT NULL,
    validation_state character varying(50) DEFAULT 'YELLOW'::character varying NOT NULL,
    error_reasons text[] DEFAULT '{}'::text[] NOT NULL,
    matched_ledger_id uuid,
    generated_voucher_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.import_rows FORCE ROW LEVEL SECURITY;


--
-- Name: invoice_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_items (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    item_id uuid,
    description character varying(500) NOT NULL,
    hsn_sac_code character varying(20) NOT NULL,
    quantity numeric(18,4) DEFAULT 1 NOT NULL,
    uom character varying(20) DEFAULT 'NOS'::character varying NOT NULL,
    unit_price numeric(18,4) DEFAULT 0 NOT NULL,
    discount_percent numeric(5,2) DEFAULT 0.00 NOT NULL,
    discount_amount numeric(18,4) DEFAULT 0 NOT NULL,
    taxable_amount numeric(18,4) DEFAULT 0 NOT NULL,
    gst_rate_percent numeric(5,2) DEFAULT 0.00 NOT NULL,
    cgst_amount numeric(18,4) DEFAULT 0 NOT NULL,
    sgst_amount numeric(18,4) DEFAULT 0 NOT NULL,
    igst_amount numeric(18,4) DEFAULT 0 NOT NULL,
    cess_amount numeric(18,4) DEFAULT 0 NOT NULL,
    total_amount numeric(18,4) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.invoice_items FORCE ROW LEVEL SECURITY;


--
-- Name: invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoices (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    financial_year_id uuid NOT NULL,
    party_id uuid NOT NULL,
    invoice_number character varying(100) NOT NULL,
    invoice_date date NOT NULL,
    due_date date NOT NULL,
    status character varying(50) DEFAULT 'DRAFT'::character varying NOT NULL,
    supply_type character varying(50) DEFAULT 'INTRA_STATE'::character varying NOT NULL,
    place_of_supply_state_code character varying(2) NOT NULL,
    subtotal_amount numeric(18,4) DEFAULT 0 NOT NULL,
    cgst_amount numeric(18,4) DEFAULT 0 NOT NULL,
    sgst_amount numeric(18,4) DEFAULT 0 NOT NULL,
    igst_amount numeric(18,4) DEFAULT 0 NOT NULL,
    cess_amount numeric(18,4) DEFAULT 0 NOT NULL,
    round_off_amount numeric(18,4) DEFAULT 0 NOT NULL,
    total_amount numeric(18,4) DEFAULT 0 NOT NULL,
    notes text,
    terms_and_conditions text,
    voucher_id uuid,
    idempotency_key character varying(255),
    approval_status character varying(50) DEFAULT 'NONE'::character varying NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    rejection_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    document_type character varying(50) DEFAULT 'TAX_INVOICE'::character varying NOT NULL,
    is_rcm boolean DEFAULT false NOT NULL,
    tax_classification character varying(50) DEFAULT 'TAXABLE'::character varying NOT NULL,
    promise_to_pay_date date,
    promise_to_pay_notes text,
    party_name_snapshot character varying(255),
    party_trade_name_snapshot character varying(255),
    party_registration_type_snapshot character varying(50),
    party_gstin_snapshot character varying(15),
    party_pan_snapshot character varying(10),
    billing_address_snapshot jsonb,
    shipping_address_snapshot jsonb,
    tax_rule_version_snapshot character varying(50),
    tax_rate_sources_snapshot jsonb
);

ALTER TABLE ONLY public.invoices FORCE ROW LEVEL SECURITY;


--
-- Name: items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.items (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    item_code character varying(100) NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    hsn_sac_code character varying(20) NOT NULL,
    item_type character varying(50) DEFAULT 'GOODS'::character varying NOT NULL,
    uom character varying(20) DEFAULT 'NOS'::character varying NOT NULL,
    unit_price numeric(18,4) DEFAULT 0 NOT NULL,
    gst_rate_percent numeric(5,2) DEFAULT 18.00 NOT NULL,
    cess_rate_percent numeric(5,2) DEFAULT 0.00 NOT NULL,
    sales_ledger_id uuid,
    purchase_ledger_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.items FORCE ROW LEVEL SECURITY;


--
-- Name: job_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_roles (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(100) NOT NULL,
    code character varying(60) NOT NULL,
    description text,
    sort_order integer DEFAULT 10 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.job_roles FORCE ROW LEVEL SECURITY;


--
-- Name: journal_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.journal_entries (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    voucher_id uuid NOT NULL,
    ledger_id uuid NOT NULL,
    entry_type character varying(10) NOT NULL,
    amount numeric(20,4) NOT NULL,
    foreign_amount numeric(20,4),
    currency character varying(3) DEFAULT 'INR'::character varying NOT NULL,
    narration text,
    line_index integer NOT NULL,
    CONSTRAINT chk_journal_entry_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT chk_journal_entry_type CHECK (((entry_type)::text = ANY (ARRAY[('DEBIT'::character varying)::text, ('CREDIT'::character varying)::text])))
);

ALTER TABLE ONLY public.journal_entries FORCE ROW LEVEL SECURITY;


--
-- Name: ledger_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ledger_groups (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    parent_group_id uuid,
    code character varying(50) NOT NULL,
    name character varying(150) NOT NULL,
    nature character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    system_key character varying(100),
    is_system boolean DEFAULT false NOT NULL,
    is_locked boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    source character varying(50) DEFAULT 'USER'::character varying NOT NULL,
    seed_version character varying(20),
    report character varying(50) DEFAULT 'BALANCE_SHEET'::character varying NOT NULL,
    affects_gross_profit boolean DEFAULT false NOT NULL,
    normal_balance character varying(10) DEFAULT 'DEBIT'::character varying NOT NULL,
    tally_group_name character varying(150),
    schedule_iii_mapping character varying(150)
);

ALTER TABLE ONLY public.ledger_groups FORCE ROW LEVEL SECURITY;


--
-- Name: ledgers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ledgers (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    group_id uuid NOT NULL,
    code character varying(50) NOT NULL,
    name character varying(150) NOT NULL,
    currency character varying(3) DEFAULT 'INR'::character varying NOT NULL,
    opening_balance numeric(20,4) DEFAULT 0.0000 NOT NULL,
    current_balance numeric(20,4) DEFAULT 0.0000 NOT NULL,
    is_bank_or_cash boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    system_key character varying(100),
    is_system boolean DEFAULT false NOT NULL,
    is_locked boolean DEFAULT false NOT NULL,
    source character varying(50) DEFAULT 'USER'::character varying NOT NULL,
    seed_version character varying(20),
    schedule_iii_mapping character varying(150),
    tally_ledger_name character varying(150),
    gst_tax_type character varying(50),
    gst_rate numeric(5,2)
);

ALTER TABLE ONLY public.ledgers FORCE ROW LEVEL SECURITY;


--
-- Name: migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.migrations (
    id integer NOT NULL,
    "timestamp" bigint NOT NULL,
    name character varying NOT NULL
);


--
-- Name: migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.migrations_id_seq OWNED BY public.migrations.id;


--
-- Name: notification_dispatch_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_dispatch_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    event_type character varying(64) NOT NULL,
    entity_type character varying(32) NOT NULL,
    entity_id uuid NOT NULL,
    recipient_type character varying(32) NOT NULL,
    recipient_address character varying(255) NOT NULL,
    channel character varying(32) NOT NULL,
    offset_day_triggered integer NOT NULL,
    status character varying(32) DEFAULT 'SENT'::character varying NOT NULL,
    error_message text,
    dispatched_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone
);

ALTER TABLE ONLY public.notification_dispatch_logs FORCE ROW LEVEL SECURITY;


--
-- Name: notification_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_settings (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid,
    event_type character varying(64) NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    trigger_type character varying(32) DEFAULT 'OFFSET_SCHEDULED'::character varying NOT NULL,
    offsets_days integer[] DEFAULT '{7,3,1}'::integer[] NOT NULL,
    dispatch_time time without time zone DEFAULT '09:30:00'::time without time zone NOT NULL,
    timezone character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
    enable_in_app boolean DEFAULT true NOT NULL,
    enable_email boolean DEFAULT true NOT NULL,
    enable_whatsapp boolean DEFAULT false NOT NULL,
    enable_sms boolean DEFAULT false NOT NULL,
    include_payment_link boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.notification_settings FORCE ROW LEVEL SECURITY;


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    message text NOT NULL,
    type character varying(50) DEFAULT 'INVOICE_ISSUED'::character varying NOT NULL,
    entity_type character varying(50),
    entity_id uuid,
    is_read boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.notifications FORCE ROW LEVEL SECURITY;


--
-- Name: number_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.number_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    series_id uuid NOT NULL,
    company_id uuid NOT NULL,
    doc_type character varying(32) NOT NULL,
    document_id uuid NOT NULL,
    allocated_number character varying(64) NOT NULL,
    seq_number integer NOT NULL,
    status character varying(16) DEFAULT 'ISSUED'::character varying NOT NULL,
    cancellation_reason text,
    allocated_at timestamp with time zone DEFAULT now() NOT NULL,
    allocated_by uuid NOT NULL
);


--
-- Name: numbering_series; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.numbering_series (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    branch_id uuid,
    doc_type character varying(32) NOT NULL,
    series_code character varying(32) NOT NULL,
    format_pattern character varying(128) NOT NULL,
    seq_padding integer DEFAULT 5 NOT NULL,
    start_seq integer DEFAULT 1 NOT NULL,
    current_seq integer DEFAULT 0 NOT NULL,
    reset_frequency character varying(16) DEFAULT 'YEARLY'::character varying NOT NULL,
    is_manual boolean DEFAULT false NOT NULL,
    is_locked boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.numbering_series FORCE ROW LEVEL SECURITY;


--
-- Name: outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.outbox (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    aggregate_type character varying(100) NOT NULL,
    aggregate_id uuid NOT NULL,
    event_type character varying(100) NOT NULL,
    payload jsonb NOT NULL,
    status character varying(50) DEFAULT 'PENDING'::character varying NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp without time zone
);

ALTER TABLE ONLY public.outbox FORCE ROW LEVEL SECURITY;


--
-- Name: parties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.parties (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    trade_name character varying(255),
    party_type character varying(50) DEFAULT 'CUSTOMER'::character varying NOT NULL,
    gstin character varying(15),
    pan character varying(10),
    email character varying(255),
    phone character varying(50),
    billing_address_line1 character varying(255),
    billing_address_line2 character varying(255),
    billing_city character varying(100),
    billing_state character varying(100),
    billing_state_code character varying(2) DEFAULT '27'::character varying NOT NULL,
    billing_pincode character varying(10),
    shipping_address_line1 character varying(255),
    shipping_city character varying(100),
    shipping_state_code character varying(2),
    shipping_pincode character varying(10),
    credit_limit numeric(18,4) DEFAULT 0 NOT NULL,
    payment_terms_days integer DEFAULT 30 NOT NULL,
    ledger_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    party_code character varying(50),
    registration_type character varying(50) DEFAULT 'REGULAR'::character varying NOT NULL,
    currency character varying(3) DEFAULT 'INR'::character varying NOT NULL
);

ALTER TABLE ONLY public.parties FORCE ROW LEVEL SECURITY;


--
-- Name: party_addresses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.party_addresses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    party_id uuid NOT NULL,
    registration_id uuid,
    address_type character varying(20) DEFAULT 'BILLING'::character varying NOT NULL,
    label character varying(100) DEFAULT 'Main Office'::character varying NOT NULL,
    address_line1 character varying(255) NOT NULL,
    address_line2 character varying(255),
    city character varying(100) NOT NULL,
    state_code character varying(2) NOT NULL,
    pincode character varying(10) NOT NULL,
    country character varying(3) DEFAULT 'IND'::character varying NOT NULL,
    is_default_billing boolean DEFAULT false NOT NULL,
    is_default_shipping boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.party_addresses FORCE ROW LEVEL SECURITY;


--
-- Name: party_ledger_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.party_ledger_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    party_id uuid NOT NULL,
    ledger_id uuid NOT NULL,
    link_type character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.party_ledger_links FORCE ROW LEVEL SECURITY;


--
-- Name: party_registrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.party_registrations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    party_id uuid NOT NULL,
    registration_type character varying(50) NOT NULL,
    gstin character varying(15),
    state_code character varying(2) NOT NULL,
    legal_name character varying(255),
    trade_name character varying(255),
    status character varying(50) DEFAULT 'ACTIVE'::character varying NOT NULL,
    valid_from date DEFAULT CURRENT_DATE NOT NULL,
    valid_to date,
    verification_status character varying(50) DEFAULT 'UNVERIFIED'::character varying NOT NULL,
    verified_at timestamp with time zone,
    verification_source character varying(100),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_gstin_registration_type CHECK (((((registration_type)::text = ANY (ARRAY[('UNREGISTERED'::character varying)::text, ('OVERSEAS'::character varying)::text])) AND (gstin IS NULL)) OR (((registration_type)::text <> ALL (ARRAY[('UNREGISTERED'::character varying)::text, ('OVERSEAS'::character varying)::text])) AND (gstin IS NOT NULL))))
);

ALTER TABLE ONLY public.party_registrations FORCE ROW LEVEL SECURITY;


--
-- Name: payment_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_links (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    party_id uuid NOT NULL,
    provider character varying(32) DEFAULT 'RAZORPAY'::character varying NOT NULL,
    link_id character varying(128) NOT NULL,
    short_url character varying(512) NOT NULL,
    amount numeric(20,4) NOT NULL,
    currency character varying(10) DEFAULT 'INR'::character varying NOT NULL,
    status character varying(32) DEFAULT 'CREATED'::character varying NOT NULL,
    paid_at timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.payment_links FORCE ROW LEVEL SECURITY;


--
-- Name: permission_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permission_roles (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(100) NOT NULL,
    code character varying(60) NOT NULL,
    description text,
    is_system boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    permissions jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.permission_roles FORCE ROW LEVEL SECURITY;


--
-- Name: practice_bill_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_bill_lines (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    bill_id uuid NOT NULL,
    line_type character varying(30) DEFAULT 'TIME'::character varying NOT NULL,
    description character varying(255) NOT NULL,
    service_type_id uuid,
    time_entry_id uuid,
    client_service_id uuid,
    hours numeric(8,2) DEFAULT 1 NOT NULL,
    rate numeric(12,2) DEFAULT 0 NOT NULL,
    amount numeric(14,2) DEFAULT 0 NOT NULL,
    gst_rate numeric(5,2) DEFAULT 18 NOT NULL,
    is_written_off boolean DEFAULT false NOT NULL
);

ALTER TABLE ONLY public.practice_bill_lines FORCE ROW LEVEL SECURITY;


--
-- Name: practice_bills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_bills (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    bill_number character varying(60) NOT NULL,
    bill_date date NOT NULL,
    due_date date NOT NULL,
    status character varying(30) DEFAULT 'DRAFT'::character varying NOT NULL,
    subtotal numeric(14,2) DEFAULT 0 NOT NULL,
    gst_amount numeric(14,2) DEFAULT 0 NOT NULL,
    total_amount numeric(14,2) DEFAULT 0 NOT NULL,
    retainer_applied numeric(14,2) DEFAULT 0 NOT NULL,
    invoice_id uuid,
    notes text,
    created_by_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_bills FORCE ROW LEVEL SECURITY;


--
-- Name: practice_custom_fields; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_custom_fields (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    entity_type character varying(20) NOT NULL,
    field_key character varying(80) NOT NULL,
    label character varying(120) NOT NULL,
    field_type character varying(30) DEFAULT 'text'::character varying NOT NULL,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_required boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_custom_fields FORCE ROW LEVEL SECURITY;


--
-- Name: practice_engagement_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_engagement_templates (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(180) NOT NULL,
    description text,
    body_template text NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_engagement_templates FORCE ROW LEVEL SECURITY;


--
-- Name: practice_engagements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_engagements (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    proposal_id uuid,
    template_id uuid,
    title character varying(255) NOT NULL,
    status character varying(30) DEFAULT 'DRAFT'::character varying NOT NULL,
    engagement_letter_file_id uuid,
    signature_file_id uuid,
    scope_of_services jsonb DEFAULT '[]'::jsonb NOT NULL,
    fee_schedule jsonb DEFAULT '[]'::jsonb NOT NULL,
    letter_body text,
    start_date date NOT NULL,
    end_date date,
    signed_by_client_at timestamp with time zone,
    signed_by_client_name character varying(180),
    signed_by_client_email character varying(180),
    signed_by_client_ip character varying(80),
    signed_by_firm_at timestamp with time zone,
    signed_by_firm_user_id uuid,
    document_sha256 character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_engagements FORCE ROW LEVEL SECURITY;


--
-- Name: practice_job_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_job_comments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    job_id uuid NOT NULL,
    user_id uuid,
    author_name character varying(255) NOT NULL,
    comment text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_job_comments FORCE ROW LEVEL SECURITY;


--
-- Name: practice_job_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_job_reviews (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    job_id uuid NOT NULL,
    stage character varying(60) NOT NULL,
    action character varying(40) NOT NULL,
    actor_user_id uuid NOT NULL,
    actor_name character varying(180) NOT NULL,
    actor_role character varying(80) NOT NULL,
    notes text,
    deliverable_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_job_reviews FORCE ROW LEVEL SECURITY;


--
-- Name: practice_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_jobs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    template_id uuid,
    title character varying(255) NOT NULL,
    job_type character varying(80) NOT NULL,
    period character varying(40) NOT NULL,
    stage character varying(40) DEFAULT 'BACKLOG'::character varying NOT NULL,
    priority character varying(20) DEFAULT 'MEDIUM'::character varying NOT NULL,
    due_date date NOT NULL,
    assigned_to_user_id uuid,
    is_recurring boolean DEFAULT false NOT NULL,
    recurrence_frequency character varying(30),
    next_spawned_job_id uuid,
    filing_ack_number character varying(120),
    checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    service_type_id uuid,
    stages jsonb DEFAULT '[]'::jsonb NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    labels jsonb DEFAULT '[]'::jsonb NOT NULL,
    preparer_user_id uuid,
    reviewer_user_id uuid,
    partner_user_id uuid,
    review_status character varying(30) DEFAULT 'NONE'::character varying NOT NULL,
    review_notes text,
    stage_state jsonb DEFAULT '{}'::jsonb NOT NULL
);

ALTER TABLE ONLY public.practice_jobs FORCE ROW LEVEL SECURITY;


--
-- Name: practice_labels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_labels (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    color character varying(30) DEFAULT 'brand'::character varying NOT NULL,
    entity_type character varying(20) DEFAULT 'ALL'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_labels FORCE ROW LEVEL SECURITY;


--
-- Name: practice_notices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_notices (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    authority character varying(30) DEFAULT 'GST'::character varying NOT NULL,
    notice_type character varying(120) NOT NULL,
    notice_no character varying(120) NOT NULL,
    section character varying(120),
    received_date date NOT NULL,
    response_due_date date NOT NULL,
    status character varying(30) DEFAULT 'NEW'::character varying NOT NULL,
    assigned_staff_id uuid,
    amount_involved numeric(14,2),
    documents jsonb DEFAULT '[]'::jsonb NOT NULL,
    response_notes text,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_notices FORCE ROW LEVEL SECURITY;


--
-- Name: practice_notification_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_notification_rules (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    event_type character varying(40) NOT NULL,
    days_before integer DEFAULT 3 NOT NULL,
    recipients jsonb DEFAULT '["ASSIGNEE", "CLIENT"]'::jsonb NOT NULL,
    template_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    last_run_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_notification_rules FORCE ROW LEVEL SECURITY;


--
-- Name: practice_proposal_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_proposal_lines (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    proposal_id uuid NOT NULL,
    service_type_id uuid,
    description character varying(255) NOT NULL,
    fee_type character varying(20) DEFAULT 'RECURRING'::character varying NOT NULL,
    fee_amount numeric(14,2) DEFAULT 0 NOT NULL,
    recurrence_frequency character varying(30),
    estimated_hours numeric(6,2) DEFAULT 0 NOT NULL,
    hourly_rate numeric(12,2) DEFAULT 0 NOT NULL,
    gst_rate numeric(5,2) DEFAULT 18 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);

ALTER TABLE ONLY public.practice_proposal_lines FORCE ROW LEVEL SECURITY;


--
-- Name: practice_proposals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_proposals (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid,
    prospect_name character varying(255),
    prospect_email character varying(255),
    status character varying(30) DEFAULT 'DRAFT'::character varying NOT NULL,
    valid_until date NOT NULL,
    created_by_user_id uuid NOT NULL,
    accepted_at timestamp with time zone,
    total_value numeric(14,2) DEFAULT 0 NOT NULL,
    gst_amount numeric(14,2) DEFAULT 0 NOT NULL,
    currency character varying(10) DEFAULT 'INR'::character varying NOT NULL,
    notes text,
    pdf_file_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_proposals FORCE ROW LEVEL SECURITY;


--
-- Name: practice_reminder_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_reminder_templates (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    event_type character varying(40) NOT NULL,
    channel character varying(20) DEFAULT 'EMAIL'::character varying NOT NULL,
    name character varying(150) NOT NULL,
    subject character varying(255) NOT NULL,
    body_template text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.practice_reminder_templates FORCE ROW LEVEL SECURITY;


--
-- Name: practice_time_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_time_entries (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    job_id uuid,
    user_id uuid NOT NULL,
    minutes integer DEFAULT 0 NOT NULL,
    is_billable boolean DEFAULT true NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    service_type_id uuid,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    hourly_rate numeric(12,2) DEFAULT 0 NOT NULL,
    approval_status character varying(20) DEFAULT 'DRAFT'::character varying NOT NULL,
    bill_id uuid,
    is_write_off boolean DEFAULT false NOT NULL
);

ALTER TABLE ONLY public.practice_time_entries FORCE ROW LEVEL SECURITY;


--
-- Name: recurring_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recurring_schedules (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    party_id uuid NOT NULL,
    frequency character varying(32) NOT NULL,
    status character varying(32) DEFAULT 'ACTIVE'::character varying NOT NULL,
    next_run_date date NOT NULL,
    last_run_date date,
    end_date date,
    template_payload jsonb NOT NULL,
    total_runs integer DEFAULT 0 NOT NULL,
    max_runs integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.recurring_schedules FORCE ROW LEVEL SECURITY;


--
-- Name: sales_discovery_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_discovery_tickets (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    transaction_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    status character varying(50) DEFAULT 'OPEN'::character varying NOT NULL,
    classification character varying(50),
    generated_voucher_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.sales_discovery_tickets FORCE ROW LEVEL SECURITY;


--
-- Name: service_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_types (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    code character varying(60) NOT NULL,
    category character varying(80) DEFAULT 'General'::character varying NOT NULL,
    description text,
    frequency character varying(30) DEFAULT 'MONTHLY'::character varying NOT NULL,
    custom_recurrence_rule character varying(255),
    default_due_date_rule jsonb DEFAULT '{"basis": "period_end", "offsetDays": 20}'::jsonb NOT NULL,
    default_stages jsonb DEFAULT '[]'::jsonb NOT NULL,
    default_checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    default_assignee_role character varying(60),
    default_priority character varying(20) DEFAULT 'MEDIUM'::character varying NOT NULL,
    estimated_hours numeric(6,2) DEFAULT 2 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    is_system_seeded boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 100 NOT NULL,
    statutory_form_ref character varying(80),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.service_types FORCE ROW LEVEL SECURITY;


--
-- Name: setting_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.setting_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    setting_key character varying(128) NOT NULL,
    scope public.setting_scope_enum NOT NULL,
    scope_id uuid,
    old_value jsonb,
    new_value jsonb,
    changed_by uuid,
    change_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: setting_values; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.setting_values (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    setting_key character varying(128) NOT NULL,
    scope public.setting_scope_enum DEFAULT 'PLATFORM'::public.setting_scope_enum NOT NULL,
    scope_id uuid,
    value jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid
);


--
-- Name: staff_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_assignments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role character varying(50) DEFAULT 'SENIOR_ACCOUNTANT'::character varying NOT NULL,
    is_lead boolean DEFAULT false NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.staff_assignments FORCE ROW LEVEL SECURITY;


--
-- Name: tally_connectors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tally_connectors (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    machine_name character varying(255) NOT NULL,
    connector_version character varying(50) DEFAULT '1.0.0'::character varying NOT NULL,
    tally_version character varying(50) DEFAULT 'TallyPrime 4.0'::character varying NOT NULL,
    tally_port integer DEFAULT 9000 NOT NULL,
    status character varying(50) DEFAULT 'OFFLINE'::character varying NOT NULL,
    last_heartbeat_at timestamp with time zone,
    active_tally_company character varying(255),
    secret_token_encrypted text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.tally_connectors FORCE ROW LEVEL SECURITY;


--
-- Name: tally_masters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tally_masters (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    parent_group character varying(255) NOT NULL,
    gstin character varying(15),
    state character varying(100),
    opening_balance numeric(18,4) DEFAULT 0 NOT NULL,
    is_party boolean DEFAULT false NOT NULL,
    synced_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.tally_masters FORCE ROW LEVEL SECURITY;


--
-- Name: tally_posting_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tally_posting_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    voucher_id uuid NOT NULL,
    tally_guid character varying(100),
    tally_voucher_number character varying(100),
    posting_status character varying(50) DEFAULT 'PENDING'::character varying NOT NULL,
    payload_sent jsonb,
    read_back_data jsonb,
    verification_status character varying(50) DEFAULT 'PENDING'::character varying NOT NULL,
    error_message text,
    sent_at timestamp with time zone,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.tally_posting_logs FORCE ROW LEVEL SECURITY;


--
-- Name: task_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_comments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    task_id uuid NOT NULL,
    user_id uuid NOT NULL,
    comment text NOT NULL,
    is_internal_only boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.task_comments FORCE ROW LEVEL SECURITY;


--
-- Name: team_invitations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_invitations (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    email character varying(255) NOT NULL,
    name character varying(180),
    invited_role character varying(60) DEFAULT 'STAFF_ACCOUNTANT'::character varying NOT NULL,
    permission_role_id uuid,
    invited_by_user_id uuid NOT NULL,
    token character varying(120) NOT NULL,
    status character varying(30) DEFAULT 'PENDING'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.team_invitations FORCE ROW LEVEL SECURITY;


--
-- Name: tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenants (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(255) NOT NULL,
    slug character varying(100) NOT NULL,
    plan character varying(50) DEFAULT 'STARTER'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    practice_mode character varying(20) DEFAULT 'FIRM'::character varying NOT NULL,
    review_mode character varying(20) DEFAULT 'ENFORCED'::character varying NOT NULL
);


--
-- Name: user_favorite_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_favorite_reports (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    company_id uuid NOT NULL,
    report_key character varying(64) NOT NULL,
    display_order integer DEFAULT 0 NOT NULL,
    default_period character varying(32) DEFAULT 'THIS_MONTH'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.user_favorite_reports FORCE ROW LEVEL SECURITY;


--
-- Name: voucher_sequences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voucher_sequences (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    voucher_type character varying(50) NOT NULL,
    series character varying(50) DEFAULT 'DEFAULT'::character varying NOT NULL,
    financial_year_id uuid NOT NULL,
    last_sequence bigint DEFAULT 0 NOT NULL,
    prefix character varying(20) DEFAULT ''::character varying NOT NULL,
    suffix character varying(20) DEFAULT ''::character varying NOT NULL,
    padding integer DEFAULT 4 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.voucher_sequences FORCE ROW LEVEL SECURITY;


--
-- Name: vouchers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vouchers (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    company_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    financial_year_id uuid NOT NULL,
    voucher_type character varying(50) NOT NULL,
    voucher_number character varying(100) NOT NULL,
    voucher_date date NOT NULL,
    status character varying(50) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(20,4) DEFAULT 0.0000 NOT NULL,
    idempotency_key character varying(255),
    reversal_of_id uuid,
    narration text,
    created_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.vouchers FORCE ROW LEVEL SECURITY;


--
-- Name: workflow_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workflow_templates (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(150) NOT NULL,
    job_type character varying(80) NOT NULL,
    description text,
    is_recurring boolean DEFAULT false NOT NULL,
    recurrence_frequency character varying(30),
    default_due_day integer DEFAULT 20 NOT NULL,
    stages jsonb DEFAULT '[]'::jsonb NOT NULL,
    checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    service_type_id uuid,
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    stage_configs jsonb DEFAULT '[]'::jsonb NOT NULL
);

ALTER TABLE ONLY public.workflow_templates FORCE ROW LEVEL SECURITY;


--
-- Name: migrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migrations ALTER COLUMN id SET DEFAULT nextval('public.migrations_id_seq'::regclass);


--
-- Name: migrations PK_8c82d7f526340ab734260ea46be; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migrations
    ADD CONSTRAINT "PK_8c82d7f526340ab734260ea46be" PRIMARY KEY (id);


--
-- Name: client_contacts PK_client_contacts; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_contacts
    ADD CONSTRAINT "PK_client_contacts" PRIMARY KEY (id);


--
-- Name: client_credentials PK_client_credentials; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_credentials
    ADD CONSTRAINT "PK_client_credentials" PRIMARY KEY (id);


--
-- Name: client_job_role_assignments PK_client_job_role_assignments; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_job_role_assignments
    ADD CONSTRAINT "PK_client_job_role_assignments" PRIMARY KEY (id);


--
-- Name: client_services PK_client_services; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_services
    ADD CONSTRAINT "PK_client_services" PRIMARY KEY (id);


--
-- Name: client_team_members PK_client_team_members; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_team_members
    ADD CONSTRAINT "PK_client_team_members" PRIMARY KEY (id);


--
-- Name: document_files PK_document_files; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_files
    ADD CONSTRAINT "PK_document_files" PRIMARY KEY (id);


--
-- Name: document_folders PK_document_folders; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_folders
    ADD CONSTRAINT "PK_document_folders" PRIMARY KEY (id);


--
-- Name: job_roles PK_job_roles; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_roles
    ADD CONSTRAINT "PK_job_roles" PRIMARY KEY (id);


--
-- Name: permission_roles PK_permission_roles; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permission_roles
    ADD CONSTRAINT "PK_permission_roles" PRIMARY KEY (id);


--
-- Name: practice_bill_lines PK_practice_bill_lines; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_bill_lines
    ADD CONSTRAINT "PK_practice_bill_lines" PRIMARY KEY (id);


--
-- Name: practice_bills PK_practice_bills; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_bills
    ADD CONSTRAINT "PK_practice_bills" PRIMARY KEY (id);


--
-- Name: practice_custom_fields PK_practice_custom_fields; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_custom_fields
    ADD CONSTRAINT "PK_practice_custom_fields" PRIMARY KEY (id);


--
-- Name: practice_engagement_templates PK_practice_engagement_templates; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_engagement_templates
    ADD CONSTRAINT "PK_practice_engagement_templates" PRIMARY KEY (id);


--
-- Name: practice_engagements PK_practice_engagements; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_engagements
    ADD CONSTRAINT "PK_practice_engagements" PRIMARY KEY (id);


--
-- Name: practice_job_comments PK_practice_job_comments; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_job_comments
    ADD CONSTRAINT "PK_practice_job_comments" PRIMARY KEY (id);


--
-- Name: practice_job_reviews PK_practice_job_reviews; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_job_reviews
    ADD CONSTRAINT "PK_practice_job_reviews" PRIMARY KEY (id);


--
-- Name: practice_jobs PK_practice_jobs; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_jobs
    ADD CONSTRAINT "PK_practice_jobs" PRIMARY KEY (id);


--
-- Name: practice_labels PK_practice_labels; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_labels
    ADD CONSTRAINT "PK_practice_labels" PRIMARY KEY (id);


--
-- Name: practice_notices PK_practice_notices; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_notices
    ADD CONSTRAINT "PK_practice_notices" PRIMARY KEY (id);


--
-- Name: practice_notification_rules PK_practice_notification_rules; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_notification_rules
    ADD CONSTRAINT "PK_practice_notification_rules" PRIMARY KEY (id);


--
-- Name: practice_proposal_lines PK_practice_proposal_lines; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_proposal_lines
    ADD CONSTRAINT "PK_practice_proposal_lines" PRIMARY KEY (id);


--
-- Name: practice_proposals PK_practice_proposals; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_proposals
    ADD CONSTRAINT "PK_practice_proposals" PRIMARY KEY (id);


--
-- Name: practice_reminder_templates PK_practice_reminder_templates; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_reminder_templates
    ADD CONSTRAINT "PK_practice_reminder_templates" PRIMARY KEY (id);


--
-- Name: practice_time_entries PK_practice_time_entries; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_time_entries
    ADD CONSTRAINT "PK_practice_time_entries" PRIMARY KEY (id);


--
-- Name: service_types PK_service_types; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_types
    ADD CONSTRAINT "PK_service_types" PRIMARY KEY (id);


--
-- Name: team_invitations PK_team_invitations; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_invitations
    ADD CONSTRAINT "PK_team_invitations" PRIMARY KEY (id);


--
-- Name: workflow_templates PK_workflow_templates; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_templates
    ADD CONSTRAINT "PK_workflow_templates" PRIMARY KEY (id);


--
-- Name: client_job_role_assignments UQ_client_job_role; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_job_role_assignments
    ADD CONSTRAINT "UQ_client_job_role" UNIQUE (tenant_id, client_id, job_role_id);


--
-- Name: client_team_members UQ_client_team_member; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_team_members
    ADD CONSTRAINT "UQ_client_team_member" UNIQUE (tenant_id, client_id, user_id);


--
-- Name: team_invitations UQ_team_invitations_token; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_invitations
    ADD CONSTRAINT "UQ_team_invitations_token" UNIQUE (token);


--
-- Name: accounting_periods accounting_periods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounting_periods
    ADD CONSTRAINT accounting_periods_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: bank_accounts bank_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_accounts
    ADD CONSTRAINT bank_accounts_pkey PRIMARY KEY (id);


--
-- Name: bank_reconciliation_items bank_reconciliation_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_reconciliation_items
    ADD CONSTRAINT bank_reconciliation_items_pkey PRIMARY KEY (id);


--
-- Name: bank_statements bank_statements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_statements
    ADD CONSTRAINT bank_statements_pkey PRIMARY KEY (id);


--
-- Name: bank_transactions bank_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_transactions
    ADD CONSTRAINT bank_transactions_pkey PRIMARY KEY (id);


--
-- Name: branches branches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT branches_pkey PRIMARY KEY (id);


--
-- Name: client_document_requests client_document_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_document_requests
    ADD CONSTRAINT client_document_requests_pkey PRIMARY KEY (id);


--
-- Name: collection_reminders collection_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_reminders
    ADD CONSTRAINT collection_reminders_pkey PRIMARY KEY (id);


--
-- Name: companies companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_pkey PRIMARY KEY (id);


--
-- Name: compliance_tasks compliance_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tasks
    ADD CONSTRAINT compliance_tasks_pkey PRIMARY KEY (id);


--
-- Name: document_snapshots document_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_snapshots
    ADD CONSTRAINT document_snapshots_pkey PRIMARY KEY (id);


--
-- Name: financial_years financial_years_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_years
    ADD CONSTRAINT financial_years_pkey PRIMARY KEY (id);


--
-- Name: firm_clients firm_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firm_clients
    ADD CONSTRAINT firm_clients_pkey PRIMARY KEY (id);


--
-- Name: gateway_settlements gateway_settlements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gateway_settlements
    ADD CONSTRAINT gateway_settlements_pkey PRIMARY KEY (id);


--
-- Name: gateway_settlements gateway_settlements_settlement_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gateway_settlements
    ADD CONSTRAINT gateway_settlements_settlement_id_key UNIQUE (settlement_id);


--
-- Name: import_batches import_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_pkey PRIMARY KEY (id);


--
-- Name: import_rows import_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_rows
    ADD CONSTRAINT import_rows_pkey PRIMARY KEY (id);


--
-- Name: invoice_items invoice_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_items
    ADD CONSTRAINT invoice_items_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: items items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_pkey PRIMARY KEY (id);


--
-- Name: journal_entries journal_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_pkey PRIMARY KEY (id);


--
-- Name: ledger_groups ledger_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_groups
    ADD CONSTRAINT ledger_groups_pkey PRIMARY KEY (id);


--
-- Name: ledgers ledgers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledgers
    ADD CONSTRAINT ledgers_pkey PRIMARY KEY (id);


--
-- Name: notification_dispatch_logs notification_dispatch_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_dispatch_logs
    ADD CONSTRAINT notification_dispatch_logs_pkey PRIMARY KEY (id);


--
-- Name: notification_settings notification_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_settings
    ADD CONSTRAINT notification_settings_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: number_allocations number_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.number_allocations
    ADD CONSTRAINT number_allocations_pkey PRIMARY KEY (id);


--
-- Name: numbering_series numbering_series_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.numbering_series
    ADD CONSTRAINT numbering_series_pkey PRIMARY KEY (id);


--
-- Name: outbox outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox
    ADD CONSTRAINT outbox_pkey PRIMARY KEY (id);


--
-- Name: parties parties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_pkey PRIMARY KEY (id);


--
-- Name: party_addresses party_addresses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_addresses
    ADD CONSTRAINT party_addresses_pkey PRIMARY KEY (id);


--
-- Name: party_ledger_links party_ledger_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_ledger_links
    ADD CONSTRAINT party_ledger_links_pkey PRIMARY KEY (id);


--
-- Name: party_registrations party_registrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_registrations
    ADD CONSTRAINT party_registrations_pkey PRIMARY KEY (id);


--
-- Name: payment_links payment_links_link_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_links
    ADD CONSTRAINT payment_links_link_id_key UNIQUE (link_id);


--
-- Name: payment_links payment_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_links
    ADD CONSTRAINT payment_links_pkey PRIMARY KEY (id);


--
-- Name: recurring_schedules recurring_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_schedules
    ADD CONSTRAINT recurring_schedules_pkey PRIMARY KEY (id);


--
-- Name: report_shares report_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_shares
    ADD CONSTRAINT report_shares_pkey PRIMARY KEY (id);


--
-- Name: report_shares report_shares_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_shares
    ADD CONSTRAINT report_shares_token_key UNIQUE (token);


--
-- Name: sales_discovery_tickets sales_discovery_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_discovery_tickets
    ADD CONSTRAINT sales_discovery_tickets_pkey PRIMARY KEY (id);


--
-- Name: setting_history setting_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.setting_history
    ADD CONSTRAINT setting_history_pkey PRIMARY KEY (id);


--
-- Name: setting_values setting_values_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.setting_values
    ADD CONSTRAINT setting_values_pkey PRIMARY KEY (id);


--
-- Name: staff_assignments staff_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assignments
    ADD CONSTRAINT staff_assignments_pkey PRIMARY KEY (id);


--
-- Name: tally_connectors tally_connectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_connectors
    ADD CONSTRAINT tally_connectors_pkey PRIMARY KEY (id);


--
-- Name: tally_masters tally_masters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_masters
    ADD CONSTRAINT tally_masters_pkey PRIMARY KEY (id);


--
-- Name: tally_posting_logs tally_posting_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_posting_logs
    ADD CONSTRAINT tally_posting_logs_pkey PRIMARY KEY (id);


--
-- Name: task_comments task_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_pkey PRIMARY KEY (id);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: tenants tenants_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_slug_key UNIQUE (slug);


--
-- Name: bank_statements uq_bank_statements_hash; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_statements
    ADD CONSTRAINT uq_bank_statements_hash UNIQUE (tenant_id, bank_account_id, file_hash_sha256);


--
-- Name: staff_assignments uq_client_staff_assignment; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assignments
    ADD CONSTRAINT uq_client_staff_assignment UNIQUE (client_id, user_id);


--
-- Name: notification_settings uq_company_event; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_settings
    ADD CONSTRAINT uq_company_event UNIQUE (company_id, event_type);


--
-- Name: invoices uq_company_invoice_number; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT uq_company_invoice_number UNIQUE (company_id, invoice_number);


--
-- Name: items uq_company_item_code; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT uq_company_item_code UNIQUE (company_id, item_code);


--
-- Name: party_ledger_links uq_company_party_ledger_link; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_ledger_links
    ADD CONSTRAINT uq_company_party_ledger_link UNIQUE (company_id, party_id, link_type);


--
-- Name: voucher_sequences uq_company_voucher_sequence; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_sequences
    ADD CONSTRAINT uq_company_voucher_sequence UNIQUE (company_id, voucher_type, series, financial_year_id);


--
-- Name: import_batches uq_import_batches_hash; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT uq_import_batches_hash UNIQUE (tenant_id, company_id, file_hash_sha256);


--
-- Name: tally_masters uq_tally_masters_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_masters
    ADD CONSTRAINT uq_tally_masters_name UNIQUE (company_id, name);


--
-- Name: firm_clients uq_tenant_client_code; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firm_clients
    ADD CONSTRAINT uq_tenant_client_code UNIQUE (tenant_id, client_code);


--
-- Name: firm_clients uq_tenant_company_client; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firm_clients
    ADD CONSTRAINT uq_tenant_company_client UNIQUE (tenant_id, company_id);


--
-- Name: user_favorite_reports uq_user_favorite; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorite_reports
    ADD CONSTRAINT uq_user_favorite UNIQUE (user_id, company_id, report_key);


--
-- Name: user_favorite_reports user_favorite_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorite_reports
    ADD CONSTRAINT user_favorite_reports_pkey PRIMARY KEY (id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: voucher_sequences voucher_sequences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_sequences
    ADD CONSTRAINT voucher_sequences_pkey PRIMARY KEY (id);


--
-- Name: vouchers vouchers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vouchers
    ADD CONSTRAINT vouchers_pkey PRIMARY KEY (id);


--
-- Name: IDX_client_contacts_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_contacts_client_id" ON public.client_contacts USING btree (client_id);


--
-- Name: IDX_client_contacts_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_contacts_tenant_id" ON public.client_contacts USING btree (tenant_id);


--
-- Name: IDX_client_credentials_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_credentials_client_id" ON public.client_credentials USING btree (client_id);


--
-- Name: IDX_client_credentials_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_credentials_tenant_id" ON public.client_credentials USING btree (tenant_id);


--
-- Name: IDX_client_job_role_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_job_role_tenant" ON public.client_job_role_assignments USING btree (tenant_id);


--
-- Name: IDX_client_services_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_services_client_id" ON public.client_services USING btree (client_id);


--
-- Name: IDX_client_services_service_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_services_service_type_id" ON public.client_services USING btree (service_type_id);


--
-- Name: IDX_client_services_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_services_tenant_id" ON public.client_services USING btree (tenant_id);


--
-- Name: IDX_client_team_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_client_team_tenant" ON public.client_team_members USING btree (tenant_id);


--
-- Name: IDX_compliance_tasks_service_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_compliance_tasks_service_type_id" ON public.compliance_tasks USING btree (service_type_id);


--
-- Name: IDX_document_files_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_files_client_id" ON public.document_files USING btree (client_id);


--
-- Name: IDX_document_files_file_group_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_files_file_group_id" ON public.document_files USING btree (file_group_id);


--
-- Name: IDX_document_files_folder_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_files_folder_id" ON public.document_files USING btree (folder_id);


--
-- Name: IDX_document_files_is_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_files_is_deleted" ON public.document_files USING btree (is_deleted);


--
-- Name: IDX_document_files_is_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_files_is_latest" ON public.document_files USING btree (is_latest);


--
-- Name: IDX_document_files_request_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_files_request_id" ON public.document_files USING btree (request_id);


--
-- Name: IDX_document_files_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_files_tenant_id" ON public.document_files USING btree (tenant_id);


--
-- Name: IDX_document_folders_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_folders_client_id" ON public.document_folders USING btree (client_id);


--
-- Name: IDX_document_folders_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_document_folders_tenant_id" ON public.document_folders USING btree (tenant_id);


--
-- Name: IDX_job_roles_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_job_roles_tenant" ON public.job_roles USING btree (tenant_id);


--
-- Name: IDX_permission_roles_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_permission_roles_tenant" ON public.permission_roles USING btree (tenant_id);


--
-- Name: IDX_practice_bill_lines_bill; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_bill_lines_bill" ON public.practice_bill_lines USING btree (bill_id);


--
-- Name: IDX_practice_bills_client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_bills_client" ON public.practice_bills USING btree (client_id);


--
-- Name: IDX_practice_bills_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_bills_tenant" ON public.practice_bills USING btree (tenant_id);


--
-- Name: IDX_practice_custom_fields_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_custom_fields_entity" ON public.practice_custom_fields USING btree (entity_type);


--
-- Name: IDX_practice_custom_fields_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_custom_fields_tenant_id" ON public.practice_custom_fields USING btree (tenant_id);


--
-- Name: IDX_practice_eng_tpl_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_eng_tpl_tenant" ON public.practice_engagement_templates USING btree (tenant_id);


--
-- Name: IDX_practice_engagements_client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_engagements_client" ON public.practice_engagements USING btree (client_id);


--
-- Name: IDX_practice_engagements_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_engagements_tenant" ON public.practice_engagements USING btree (tenant_id);


--
-- Name: IDX_practice_job_comments_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_job_comments_job_id" ON public.practice_job_comments USING btree (job_id);


--
-- Name: IDX_practice_job_comments_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_job_comments_tenant_id" ON public.practice_job_comments USING btree (tenant_id);


--
-- Name: IDX_practice_job_reviews_job; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_job_reviews_job" ON public.practice_job_reviews USING btree (job_id);


--
-- Name: IDX_practice_job_reviews_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_job_reviews_tenant" ON public.practice_job_reviews USING btree (tenant_id);


--
-- Name: IDX_practice_jobs_assigned_to; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_jobs_assigned_to" ON public.practice_jobs USING btree (assigned_to_user_id);


--
-- Name: IDX_practice_jobs_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_jobs_client_id" ON public.practice_jobs USING btree (client_id);


--
-- Name: IDX_practice_jobs_due_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_jobs_due_date" ON public.practice_jobs USING btree (due_date);


--
-- Name: IDX_practice_jobs_service_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_jobs_service_type_id" ON public.practice_jobs USING btree (service_type_id);


--
-- Name: IDX_practice_jobs_stage; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_jobs_stage" ON public.practice_jobs USING btree (stage);


--
-- Name: IDX_practice_jobs_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_jobs_tenant_id" ON public.practice_jobs USING btree (tenant_id);


--
-- Name: IDX_practice_labels_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_labels_tenant_id" ON public.practice_labels USING btree (tenant_id);


--
-- Name: IDX_practice_notices_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_notices_due" ON public.practice_notices USING btree (response_due_date);


--
-- Name: IDX_practice_notices_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_notices_tenant" ON public.practice_notices USING btree (tenant_id);


--
-- Name: IDX_practice_notif_rules_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_notif_rules_tenant" ON public.practice_notification_rules USING btree (tenant_id);


--
-- Name: IDX_practice_proposal_lines_prop; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_proposal_lines_prop" ON public.practice_proposal_lines USING btree (proposal_id);


--
-- Name: IDX_practice_proposals_client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_proposals_client" ON public.practice_proposals USING btree (client_id);


--
-- Name: IDX_practice_proposals_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_proposals_tenant" ON public.practice_proposals USING btree (tenant_id);


--
-- Name: IDX_practice_rem_tpl_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_rem_tpl_tenant" ON public.practice_reminder_templates USING btree (tenant_id);


--
-- Name: IDX_practice_time_entries_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_time_entries_client_id" ON public.practice_time_entries USING btree (client_id);


--
-- Name: IDX_practice_time_entries_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_time_entries_job_id" ON public.practice_time_entries USING btree (job_id);


--
-- Name: IDX_practice_time_entries_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_practice_time_entries_tenant_id" ON public.practice_time_entries USING btree (tenant_id);


--
-- Name: IDX_service_types_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_service_types_category" ON public.service_types USING btree (category);


--
-- Name: IDX_service_types_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_service_types_code" ON public.service_types USING btree (code);


--
-- Name: IDX_service_types_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_service_types_tenant_id" ON public.service_types USING btree (tenant_id);


--
-- Name: IDX_team_invitations_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_team_invitations_email" ON public.team_invitations USING btree (email);


--
-- Name: IDX_team_invitations_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_team_invitations_tenant" ON public.team_invitations USING btree (tenant_id);


--
-- Name: IDX_workflow_templates_service_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_workflow_templates_service_type_id" ON public.workflow_templates USING btree (service_type_id);


--
-- Name: IDX_workflow_templates_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_workflow_templates_tenant_id" ON public.workflow_templates USING btree (tenant_id);


--
-- Name: idx_accounting_periods_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_accounting_periods_company_id ON public.accounting_periods USING btree (company_id);


--
-- Name: idx_accounting_periods_fy_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_accounting_periods_fy_id ON public.accounting_periods USING btree (financial_year_id);


--
-- Name: idx_accounting_periods_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_accounting_periods_tenant_id ON public.accounting_periods USING btree (tenant_id);


--
-- Name: idx_allocations_doc_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_allocations_doc_unique ON public.number_allocations USING btree (company_id, doc_type, allocated_number);


--
-- Name: idx_allocations_document_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_allocations_document_id ON public.number_allocations USING btree (document_id);


--
-- Name: idx_allocations_series_seq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_allocations_series_seq ON public.number_allocations USING btree (series_id, seq_number);


--
-- Name: idx_audit_logs_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_entity ON public.audit_logs USING btree (entity_type, entity_id);


--
-- Name: idx_audit_logs_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_tenant_id ON public.audit_logs USING btree (tenant_id);


--
-- Name: idx_bank_accounts_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_accounts_company_id ON public.bank_accounts USING btree (company_id);


--
-- Name: idx_bank_accounts_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_accounts_tenant_id ON public.bank_accounts USING btree (tenant_id);


--
-- Name: idx_bank_recon_items_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_recon_items_tenant_id ON public.bank_reconciliation_items USING btree (tenant_id);


--
-- Name: idx_bank_recon_items_txn_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_recon_items_txn_id ON public.bank_reconciliation_items USING btree (transaction_id);


--
-- Name: idx_bank_recon_items_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_recon_items_voucher_id ON public.bank_reconciliation_items USING btree (voucher_id);


--
-- Name: idx_bank_statements_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_statements_account_id ON public.bank_statements USING btree (bank_account_id);


--
-- Name: idx_bank_statements_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_statements_tenant_id ON public.bank_statements USING btree (tenant_id);


--
-- Name: idx_bank_transactions_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_transactions_account_id ON public.bank_transactions USING btree (bank_account_id);


--
-- Name: idx_bank_transactions_match_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_transactions_match_status ON public.bank_transactions USING btree (match_status);


--
-- Name: idx_bank_transactions_statement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_transactions_statement_id ON public.bank_transactions USING btree (statement_id);


--
-- Name: idx_bank_transactions_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bank_transactions_tenant_id ON public.bank_transactions USING btree (tenant_id);


--
-- Name: idx_branches_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_branches_company_id ON public.branches USING btree (company_id);


--
-- Name: idx_branches_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_branches_tenant_id ON public.branches USING btree (tenant_id);


--
-- Name: idx_collection_reminders_invoice; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_collection_reminders_invoice ON public.collection_reminders USING btree (invoice_id);


--
-- Name: idx_collection_reminders_party; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_collection_reminders_party ON public.collection_reminders USING btree (party_id);


--
-- Name: idx_collection_reminders_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_collection_reminders_tenant ON public.collection_reminders USING btree (tenant_id);


--
-- Name: idx_companies_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_companies_tenant_id ON public.companies USING btree (tenant_id);


--
-- Name: idx_compliance_tasks_assigned_to; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_tasks_assigned_to ON public.compliance_tasks USING btree (assigned_to_user_id);


--
-- Name: idx_compliance_tasks_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_tasks_client_id ON public.compliance_tasks USING btree (client_id);


--
-- Name: idx_compliance_tasks_due_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_tasks_due_date ON public.compliance_tasks USING btree (due_date);


--
-- Name: idx_compliance_tasks_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_tasks_status ON public.compliance_tasks USING btree (status);


--
-- Name: idx_compliance_tasks_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_tasks_tenant_id ON public.compliance_tasks USING btree (tenant_id);


--
-- Name: idx_dispatch_dedupe; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dispatch_dedupe ON public.notification_dispatch_logs USING btree (entity_id, event_type, offset_day_triggered, channel);


--
-- Name: idx_doc_requests_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_doc_requests_client_id ON public.client_document_requests USING btree (client_id);


--
-- Name: idx_doc_requests_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_doc_requests_status ON public.client_document_requests USING btree (status);


--
-- Name: idx_doc_requests_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_doc_requests_tenant_id ON public.client_document_requests USING btree (tenant_id);


--
-- Name: idx_document_snapshots_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_document_snapshots_company ON public.document_snapshots USING btree (company_id, created_at DESC);


--
-- Name: idx_document_snapshots_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_document_snapshots_lookup ON public.document_snapshots USING btree (document_type, document_id);


--
-- Name: idx_financial_years_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_financial_years_company_id ON public.financial_years USING btree (company_id);


--
-- Name: idx_financial_years_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_financial_years_tenant_id ON public.financial_years USING btree (tenant_id);


--
-- Name: idx_firm_clients_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_firm_clients_company_id ON public.firm_clients USING btree (company_id);


--
-- Name: idx_firm_clients_health; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_firm_clients_health ON public.firm_clients USING btree (health_status);


--
-- Name: idx_firm_clients_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_firm_clients_tenant_id ON public.firm_clients USING btree (tenant_id);


--
-- Name: idx_gateway_settlements_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gateway_settlements_company ON public.gateway_settlements USING btree (company_id);


--
-- Name: idx_gateway_settlements_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gateway_settlements_tenant ON public.gateway_settlements USING btree (tenant_id);


--
-- Name: idx_import_batches_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_batches_company_id ON public.import_batches USING btree (company_id);


--
-- Name: idx_import_batches_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_batches_status ON public.import_batches USING btree (status);


--
-- Name: idx_import_batches_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_batches_tenant_id ON public.import_batches USING btree (tenant_id);


--
-- Name: idx_import_rows_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_rows_batch_id ON public.import_rows USING btree (batch_id);


--
-- Name: idx_import_rows_matched_ledger_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_rows_matched_ledger_id ON public.import_rows USING btree (matched_ledger_id);


--
-- Name: idx_import_rows_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_rows_tenant_id ON public.import_rows USING btree (tenant_id);


--
-- Name: idx_import_rows_validation_state; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_rows_validation_state ON public.import_rows USING btree (validation_state);


--
-- Name: idx_invoice_items_invoice_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoice_items_invoice_id ON public.invoice_items USING btree (invoice_id);


--
-- Name: idx_invoice_items_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoice_items_tenant_id ON public.invoice_items USING btree (tenant_id);


--
-- Name: idx_invoices_approval_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_approval_status ON public.invoices USING btree (approval_status);


--
-- Name: idx_invoices_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_company_id ON public.invoices USING btree (company_id);


--
-- Name: idx_invoices_document_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_document_type ON public.invoices USING btree (document_type);


--
-- Name: idx_invoices_party_gstin_snapshot; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_party_gstin_snapshot ON public.invoices USING btree (party_gstin_snapshot);


--
-- Name: idx_invoices_party_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_party_id ON public.invoices USING btree (party_id);


--
-- Name: idx_invoices_promise_to_pay; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_promise_to_pay ON public.invoices USING btree (promise_to_pay_date);


--
-- Name: idx_invoices_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_status ON public.invoices USING btree (status);


--
-- Name: idx_invoices_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_tenant_id ON public.invoices USING btree (tenant_id);


--
-- Name: idx_items_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_items_code ON public.items USING btree (item_code);


--
-- Name: idx_items_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_items_company_id ON public.items USING btree (company_id);


--
-- Name: idx_items_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_items_tenant_id ON public.items USING btree (tenant_id);


--
-- Name: idx_journal_entries_ledger_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entries_ledger_id ON public.journal_entries USING btree (ledger_id);


--
-- Name: idx_journal_entries_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entries_tenant_id ON public.journal_entries USING btree (tenant_id);


--
-- Name: idx_journal_entries_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entries_voucher_id ON public.journal_entries USING btree (voucher_id);


--
-- Name: idx_ledger_groups_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledger_groups_active ON public.ledger_groups USING btree (company_id, is_active);


--
-- Name: idx_ledger_groups_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledger_groups_company_id ON public.ledger_groups USING btree (company_id);


--
-- Name: idx_ledger_groups_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledger_groups_parent ON public.ledger_groups USING btree (company_id, parent_group_id);


--
-- Name: idx_ledger_groups_system_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledger_groups_system_key ON public.ledger_groups USING btree (company_id, system_key);


--
-- Name: idx_ledger_groups_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledger_groups_tenant_id ON public.ledger_groups USING btree (tenant_id);


--
-- Name: idx_ledgers_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledgers_active ON public.ledgers USING btree (company_id, is_active);


--
-- Name: idx_ledgers_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledgers_company_id ON public.ledgers USING btree (company_id);


--
-- Name: idx_ledgers_group_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledgers_group_id ON public.ledgers USING btree (group_id);


--
-- Name: idx_ledgers_system_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledgers_system_key ON public.ledgers USING btree (company_id, system_key);


--
-- Name: idx_ledgers_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ledgers_tenant_id ON public.ledgers USING btree (tenant_id);


--
-- Name: idx_notification_settings_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notification_settings_company ON public.notification_settings USING btree (company_id);


--
-- Name: idx_notifications_read; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_read ON public.notifications USING btree (is_read);


--
-- Name: idx_notifications_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_tenant_id ON public.notifications USING btree (tenant_id);


--
-- Name: idx_notifications_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_user_id ON public.notifications USING btree (user_id);


--
-- Name: idx_numbering_series_company_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_numbering_series_company_doc ON public.numbering_series USING btree (company_id, doc_type, is_active);


--
-- Name: idx_numbering_series_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_numbering_series_unique ON public.numbering_series USING btree (company_id, doc_type, series_code);


--
-- Name: idx_outbox_aggregate; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_aggregate ON public.outbox USING btree (aggregate_type, aggregate_id);


--
-- Name: idx_outbox_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_status ON public.outbox USING btree (status);


--
-- Name: idx_outbox_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_tenant_id ON public.outbox USING btree (tenant_id);


--
-- Name: idx_parties_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parties_code ON public.parties USING btree (company_id, party_code);


--
-- Name: idx_parties_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parties_company_id ON public.parties USING btree (company_id);


--
-- Name: idx_parties_gstin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parties_gstin ON public.parties USING btree (gstin);


--
-- Name: idx_parties_reg_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parties_reg_type ON public.parties USING btree (registration_type);


--
-- Name: idx_parties_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parties_tenant_id ON public.parties USING btree (tenant_id);


--
-- Name: idx_parties_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parties_type ON public.parties USING btree (party_type);


--
-- Name: idx_party_addr_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_addr_company ON public.party_addresses USING btree (company_id);


--
-- Name: idx_party_addr_party; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_addr_party ON public.party_addresses USING btree (party_id);


--
-- Name: idx_party_addr_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_addr_tenant ON public.party_addresses USING btree (tenant_id);


--
-- Name: idx_party_link_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_link_company ON public.party_ledger_links USING btree (company_id);


--
-- Name: idx_party_link_ledger; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_link_ledger ON public.party_ledger_links USING btree (ledger_id);


--
-- Name: idx_party_link_party; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_link_party ON public.party_ledger_links USING btree (party_id);


--
-- Name: idx_party_link_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_link_tenant ON public.party_ledger_links USING btree (tenant_id);


--
-- Name: idx_party_reg_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_reg_company ON public.party_registrations USING btree (company_id);


--
-- Name: idx_party_reg_party; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_reg_party ON public.party_registrations USING btree (party_id);


--
-- Name: idx_party_reg_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_party_reg_tenant ON public.party_registrations USING btree (tenant_id);


--
-- Name: idx_payment_links_invoice; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_links_invoice ON public.payment_links USING btree (invoice_id);


--
-- Name: idx_payment_links_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_links_status ON public.payment_links USING btree (status);


--
-- Name: idx_payment_links_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_links_tenant ON public.payment_links USING btree (tenant_id);


--
-- Name: idx_recurring_schedules_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recurring_schedules_company ON public.recurring_schedules USING btree (company_id);


--
-- Name: idx_recurring_schedules_next_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recurring_schedules_next_run ON public.recurring_schedules USING btree (status, next_run_date);


--
-- Name: idx_recurring_schedules_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recurring_schedules_tenant ON public.recurring_schedules USING btree (tenant_id);


--
-- Name: idx_report_shares_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_report_shares_token ON public.report_shares USING btree (token);


--
-- Name: idx_sales_discovery_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sales_discovery_status ON public.sales_discovery_tickets USING btree (status);


--
-- Name: idx_sales_discovery_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sales_discovery_tenant_id ON public.sales_discovery_tickets USING btree (tenant_id);


--
-- Name: idx_sales_discovery_txn_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sales_discovery_txn_id ON public.sales_discovery_tickets USING btree (transaction_id);


--
-- Name: idx_setting_history_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_setting_history_key ON public.setting_history USING btree (setting_key, scope, scope_id, created_at DESC);


--
-- Name: idx_setting_values_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_setting_values_lookup ON public.setting_values USING btree (setting_key, scope, scope_id);


--
-- Name: idx_setting_values_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_setting_values_unique ON public.setting_values USING btree (setting_key, scope, COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid));


--
-- Name: idx_staff_assignments_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_assignments_client_id ON public.staff_assignments USING btree (client_id);


--
-- Name: idx_staff_assignments_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_assignments_tenant_id ON public.staff_assignments USING btree (tenant_id);


--
-- Name: idx_staff_assignments_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_assignments_user_id ON public.staff_assignments USING btree (user_id);


--
-- Name: idx_tally_connectors_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tally_connectors_company_id ON public.tally_connectors USING btree (company_id);


--
-- Name: idx_tally_connectors_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tally_connectors_tenant_id ON public.tally_connectors USING btree (tenant_id);


--
-- Name: idx_tally_masters_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tally_masters_company_id ON public.tally_masters USING btree (company_id);


--
-- Name: idx_tally_masters_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tally_masters_tenant_id ON public.tally_masters USING btree (tenant_id);


--
-- Name: idx_tally_posting_logs_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tally_posting_logs_batch_id ON public.tally_posting_logs USING btree (batch_id);


--
-- Name: idx_tally_posting_logs_posting_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tally_posting_logs_posting_status ON public.tally_posting_logs USING btree (posting_status);


--
-- Name: idx_tally_posting_logs_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tally_posting_logs_voucher_id ON public.tally_posting_logs USING btree (voucher_id);


--
-- Name: idx_task_comments_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_comments_task_id ON public.task_comments USING btree (task_id);


--
-- Name: idx_task_comments_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_task_comments_tenant_id ON public.task_comments USING btree (tenant_id);


--
-- Name: idx_uq_active_company_gstin; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_uq_active_company_gstin ON public.party_registrations USING btree (company_id, gstin) WHERE ((gstin IS NOT NULL) AND ((status)::text = 'ACTIVE'::text));


--
-- Name: idx_uq_party_default_billing; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_uq_party_default_billing ON public.party_addresses USING btree (party_id) WHERE (is_default_billing = true);


--
-- Name: idx_uq_party_default_shipping; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_uq_party_default_shipping ON public.party_addresses USING btree (party_id) WHERE (is_default_shipping = true);


--
-- Name: idx_user_fav_reports; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_fav_reports ON public.user_favorite_reports USING btree (user_id, company_id);


--
-- Name: idx_users_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_tenant_id ON public.users USING btree (tenant_id);


--
-- Name: idx_voucher_sequences_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_voucher_sequences_company_id ON public.voucher_sequences USING btree (company_id);


--
-- Name: idx_voucher_sequences_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_voucher_sequences_tenant_id ON public.voucher_sequences USING btree (tenant_id);


--
-- Name: idx_vouchers_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vouchers_branch_id ON public.vouchers USING btree (branch_id);


--
-- Name: idx_vouchers_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vouchers_company_id ON public.vouchers USING btree (company_id);


--
-- Name: idx_vouchers_idempotency; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_vouchers_idempotency ON public.vouchers USING btree (tenant_id, company_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_vouchers_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vouchers_tenant_id ON public.vouchers USING btree (tenant_id);


--
-- Name: idx_vouchers_voucher_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vouchers_voucher_date ON public.vouchers USING btree (voucher_date);


--
-- Name: uq_ledger_groups_company_system_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_ledger_groups_company_system_key ON public.ledger_groups USING btree (company_id, system_key) WHERE (system_key IS NOT NULL);


--
-- Name: uq_ledgers_company_system_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_ledgers_company_system_key ON public.ledgers USING btree (company_id, system_key) WHERE (system_key IS NOT NULL);


--
-- Name: audit_logs audit_logs_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_logs_append_only BEFORE DELETE OR UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.trg_audit_logs_append_only();


--
-- Name: ledger_groups check_ledger_group_nature_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER check_ledger_group_nature_trigger BEFORE INSERT OR UPDATE OF parent_group_id, nature ON public.ledger_groups FOR EACH ROW EXECUTE FUNCTION public.trg_check_ledger_group_nature();


--
-- Name: vouchers check_period_lock_before_voucher_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER check_period_lock_before_voucher_insert BEFORE INSERT OR UPDATE ON public.vouchers FOR EACH ROW EXECUTE FUNCTION public.trg_check_period_lock();


--
-- Name: journal_entries check_voucher_balance_deferred; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER check_voucher_balance_deferred AFTER INSERT OR UPDATE ON public.journal_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trg_verify_voucher_balance();


--
-- Name: journal_entries enforce_journal_entry_immutability; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER enforce_journal_entry_immutability BEFORE DELETE OR UPDATE ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_journal_entry_immutability();


--
-- Name: vouchers enforce_voucher_immutability; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER enforce_voucher_immutability BEFORE DELETE OR UPDATE ON public.vouchers FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_posted_immutability();


--
-- Name: ledger_groups protect_locked_ledger_groups_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER protect_locked_ledger_groups_trigger BEFORE DELETE OR UPDATE ON public.ledger_groups FOR EACH ROW EXECUTE FUNCTION public.trg_protect_locked_ledger_groups();


--
-- Name: ledgers protect_locked_ledgers_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER protect_locked_ledgers_trigger BEFORE DELETE OR UPDATE ON public.ledgers FOR EACH ROW EXECUTE FUNCTION public.trg_protect_locked_ledgers();


--
-- Name: client_contacts FK_client_contacts_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_contacts
    ADD CONSTRAINT "FK_client_contacts_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: client_credentials FK_client_credentials_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_credentials
    ADD CONSTRAINT "FK_client_credentials_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: client_services FK_client_services_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_services
    ADD CONSTRAINT "FK_client_services_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: client_services FK_client_services_service; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_services
    ADD CONSTRAINT "FK_client_services_service" FOREIGN KEY (service_type_id) REFERENCES public.service_types(id) ON DELETE CASCADE;


--
-- Name: document_files FK_document_files_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_files
    ADD CONSTRAINT "FK_document_files_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: document_files FK_document_files_folder; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_files
    ADD CONSTRAINT "FK_document_files_folder" FOREIGN KEY (folder_id) REFERENCES public.document_folders(id) ON DELETE SET NULL;


--
-- Name: document_files FK_document_files_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_files
    ADD CONSTRAINT "FK_document_files_request" FOREIGN KEY (request_id) REFERENCES public.client_document_requests(id) ON DELETE SET NULL;


--
-- Name: document_files FK_document_files_tenant; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_files
    ADD CONSTRAINT "FK_document_files_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: document_folders FK_document_folders_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_folders
    ADD CONSTRAINT "FK_document_folders_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: document_folders FK_document_folders_tenant; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_folders
    ADD CONSTRAINT "FK_document_folders_tenant" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: practice_bill_lines FK_practice_bill_lines_bill; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_bill_lines
    ADD CONSTRAINT "FK_practice_bill_lines_bill" FOREIGN KEY (bill_id) REFERENCES public.practice_bills(id) ON DELETE CASCADE;


--
-- Name: practice_bills FK_practice_bills_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_bills
    ADD CONSTRAINT "FK_practice_bills_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: practice_engagements FK_practice_engagements_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_engagements
    ADD CONSTRAINT "FK_practice_engagements_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: practice_job_comments FK_practice_job_comments_job; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_job_comments
    ADD CONSTRAINT "FK_practice_job_comments_job" FOREIGN KEY (job_id) REFERENCES public.practice_jobs(id) ON DELETE CASCADE;


--
-- Name: practice_jobs FK_practice_jobs_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_jobs
    ADD CONSTRAINT "FK_practice_jobs_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: practice_jobs FK_practice_jobs_template; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_jobs
    ADD CONSTRAINT "FK_practice_jobs_template" FOREIGN KEY (template_id) REFERENCES public.workflow_templates(id) ON DELETE SET NULL;


--
-- Name: practice_notices FK_practice_notices_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_notices
    ADD CONSTRAINT "FK_practice_notices_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: practice_proposal_lines FK_practice_proposal_lines_prop; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_proposal_lines
    ADD CONSTRAINT "FK_practice_proposal_lines_prop" FOREIGN KEY (proposal_id) REFERENCES public.practice_proposals(id) ON DELETE CASCADE;


--
-- Name: practice_proposals FK_practice_proposals_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_proposals
    ADD CONSTRAINT "FK_practice_proposals_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE SET NULL;


--
-- Name: practice_time_entries FK_practice_time_entries_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_time_entries
    ADD CONSTRAINT "FK_practice_time_entries_client" FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: practice_time_entries FK_practice_time_entries_job; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_time_entries
    ADD CONSTRAINT "FK_practice_time_entries_job" FOREIGN KEY (job_id) REFERENCES public.practice_jobs(id) ON DELETE SET NULL;


--
-- Name: accounting_periods accounting_periods_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounting_periods
    ADD CONSTRAINT accounting_periods_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: accounting_periods accounting_periods_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounting_periods
    ADD CONSTRAINT accounting_periods_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: accounting_periods accounting_periods_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounting_periods
    ADD CONSTRAINT accounting_periods_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: audit_logs audit_logs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: bank_accounts bank_accounts_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_accounts
    ADD CONSTRAINT bank_accounts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE SET NULL;


--
-- Name: bank_accounts bank_accounts_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_accounts
    ADD CONSTRAINT bank_accounts_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: bank_accounts bank_accounts_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_accounts
    ADD CONSTRAINT bank_accounts_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.ledgers(id) ON DELETE RESTRICT;


--
-- Name: bank_accounts bank_accounts_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_accounts
    ADD CONSTRAINT bank_accounts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: bank_reconciliation_items bank_reconciliation_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_reconciliation_items
    ADD CONSTRAINT bank_reconciliation_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: bank_reconciliation_items bank_reconciliation_items_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_reconciliation_items
    ADD CONSTRAINT bank_reconciliation_items_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.bank_transactions(id) ON DELETE CASCADE;


--
-- Name: bank_reconciliation_items bank_reconciliation_items_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_reconciliation_items
    ADD CONSTRAINT bank_reconciliation_items_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.vouchers(id) ON DELETE CASCADE;


--
-- Name: bank_statements bank_statements_bank_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_statements
    ADD CONSTRAINT bank_statements_bank_account_id_fkey FOREIGN KEY (bank_account_id) REFERENCES public.bank_accounts(id) ON DELETE CASCADE;


--
-- Name: bank_statements bank_statements_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_statements
    ADD CONSTRAINT bank_statements_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: bank_transactions bank_transactions_bank_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_transactions
    ADD CONSTRAINT bank_transactions_bank_account_id_fkey FOREIGN KEY (bank_account_id) REFERENCES public.bank_accounts(id) ON DELETE CASCADE;


--
-- Name: bank_transactions bank_transactions_statement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_transactions
    ADD CONSTRAINT bank_transactions_statement_id_fkey FOREIGN KEY (statement_id) REFERENCES public.bank_statements(id) ON DELETE CASCADE;


--
-- Name: bank_transactions bank_transactions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bank_transactions
    ADD CONSTRAINT bank_transactions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: branches branches_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT branches_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: branches branches_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT branches_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: client_document_requests client_document_requests_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_document_requests
    ADD CONSTRAINT client_document_requests_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: client_document_requests client_document_requests_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_document_requests
    ADD CONSTRAINT client_document_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: collection_reminders collection_reminders_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_reminders
    ADD CONSTRAINT collection_reminders_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: collection_reminders collection_reminders_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_reminders
    ADD CONSTRAINT collection_reminders_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: collection_reminders collection_reminders_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_reminders
    ADD CONSTRAINT collection_reminders_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;


--
-- Name: collection_reminders collection_reminders_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_reminders
    ADD CONSTRAINT collection_reminders_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: companies companies_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: compliance_tasks compliance_tasks_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tasks
    ADD CONSTRAINT compliance_tasks_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: compliance_tasks compliance_tasks_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tasks
    ADD CONSTRAINT compliance_tasks_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: compliance_tasks compliance_tasks_reviewed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tasks
    ADD CONSTRAINT compliance_tasks_reviewed_by_user_id_fkey FOREIGN KEY (reviewed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: compliance_tasks compliance_tasks_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tasks
    ADD CONSTRAINT compliance_tasks_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: financial_years financial_years_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_years
    ADD CONSTRAINT financial_years_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: financial_years financial_years_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_years
    ADD CONSTRAINT financial_years_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: firm_clients firm_clients_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firm_clients
    ADD CONSTRAINT firm_clients_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: firm_clients firm_clients_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firm_clients
    ADD CONSTRAINT firm_clients_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: gateway_settlements gateway_settlements_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gateway_settlements
    ADD CONSTRAINT gateway_settlements_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: gateway_settlements gateway_settlements_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gateway_settlements
    ADD CONSTRAINT gateway_settlements_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: gateway_settlements gateway_settlements_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gateway_settlements
    ADD CONSTRAINT gateway_settlements_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.vouchers(id) ON DELETE SET NULL;


--
-- Name: import_batches import_batches_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: import_batches import_batches_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE SET NULL;


--
-- Name: import_batches import_batches_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE RESTRICT;


--
-- Name: import_batches import_batches_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: import_batches import_batches_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: import_rows import_rows_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_rows
    ADD CONSTRAINT import_rows_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.import_batches(id) ON DELETE CASCADE;


--
-- Name: import_rows import_rows_generated_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_rows
    ADD CONSTRAINT import_rows_generated_voucher_id_fkey FOREIGN KEY (generated_voucher_id) REFERENCES public.vouchers(id) ON DELETE SET NULL;


--
-- Name: import_rows import_rows_matched_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_rows
    ADD CONSTRAINT import_rows_matched_ledger_id_fkey FOREIGN KEY (matched_ledger_id) REFERENCES public.ledgers(id) ON DELETE SET NULL;


--
-- Name: import_rows import_rows_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_rows
    ADD CONSTRAINT import_rows_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: invoice_items invoice_items_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_items
    ADD CONSTRAINT invoice_items_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_items invoice_items_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_items
    ADD CONSTRAINT invoice_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id) ON DELETE SET NULL;


--
-- Name: invoice_items invoice_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_items
    ADD CONSTRAINT invoice_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: invoices invoices_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: invoices invoices_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE RESTRICT;


--
-- Name: invoices invoices_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE RESTRICT;


--
-- Name: invoices invoices_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.vouchers(id) ON DELETE SET NULL;


--
-- Name: items items_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: items items_purchase_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_purchase_ledger_id_fkey FOREIGN KEY (purchase_ledger_id) REFERENCES public.ledgers(id) ON DELETE SET NULL;


--
-- Name: items items_sales_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_sales_ledger_id_fkey FOREIGN KEY (sales_ledger_id) REFERENCES public.ledgers(id) ON DELETE SET NULL;


--
-- Name: items items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.items
    ADD CONSTRAINT items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: journal_entries journal_entries_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.ledgers(id) ON DELETE RESTRICT;


--
-- Name: journal_entries journal_entries_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: journal_entries journal_entries_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.vouchers(id) ON DELETE CASCADE;


--
-- Name: ledger_groups ledger_groups_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_groups
    ADD CONSTRAINT ledger_groups_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: ledger_groups ledger_groups_parent_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_groups
    ADD CONSTRAINT ledger_groups_parent_group_id_fkey FOREIGN KEY (parent_group_id) REFERENCES public.ledger_groups(id) ON DELETE SET NULL;


--
-- Name: ledger_groups ledger_groups_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_groups
    ADD CONSTRAINT ledger_groups_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: ledgers ledgers_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledgers
    ADD CONSTRAINT ledgers_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: ledgers ledgers_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledgers
    ADD CONSTRAINT ledgers_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.ledger_groups(id) ON DELETE RESTRICT;


--
-- Name: ledgers ledgers_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledgers
    ADD CONSTRAINT ledgers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: notification_settings notification_settings_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_settings
    ADD CONSTRAINT notification_settings_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: notification_settings notification_settings_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_settings
    ADD CONSTRAINT notification_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: number_allocations number_allocations_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.number_allocations
    ADD CONSTRAINT number_allocations_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.numbering_series(id) ON DELETE RESTRICT;


--
-- Name: outbox outbox_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox
    ADD CONSTRAINT outbox_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: parties parties_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: parties parties_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.ledgers(id) ON DELETE SET NULL;


--
-- Name: parties parties_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: party_addresses party_addresses_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_addresses
    ADD CONSTRAINT party_addresses_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: party_addresses party_addresses_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_addresses
    ADD CONSTRAINT party_addresses_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;


--
-- Name: party_addresses party_addresses_registration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_addresses
    ADD CONSTRAINT party_addresses_registration_id_fkey FOREIGN KEY (registration_id) REFERENCES public.party_registrations(id) ON DELETE SET NULL;


--
-- Name: party_addresses party_addresses_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_addresses
    ADD CONSTRAINT party_addresses_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: party_ledger_links party_ledger_links_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_ledger_links
    ADD CONSTRAINT party_ledger_links_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: party_ledger_links party_ledger_links_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_ledger_links
    ADD CONSTRAINT party_ledger_links_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.ledgers(id) ON DELETE RESTRICT;


--
-- Name: party_ledger_links party_ledger_links_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_ledger_links
    ADD CONSTRAINT party_ledger_links_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;


--
-- Name: party_ledger_links party_ledger_links_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_ledger_links
    ADD CONSTRAINT party_ledger_links_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: party_registrations party_registrations_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_registrations
    ADD CONSTRAINT party_registrations_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: party_registrations party_registrations_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_registrations
    ADD CONSTRAINT party_registrations_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;


--
-- Name: party_registrations party_registrations_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_registrations
    ADD CONSTRAINT party_registrations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: payment_links payment_links_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_links
    ADD CONSTRAINT payment_links_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: payment_links payment_links_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_links
    ADD CONSTRAINT payment_links_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: payment_links payment_links_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_links
    ADD CONSTRAINT payment_links_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;


--
-- Name: payment_links payment_links_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_links
    ADD CONSTRAINT payment_links_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: recurring_schedules recurring_schedules_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_schedules
    ADD CONSTRAINT recurring_schedules_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE CASCADE;


--
-- Name: recurring_schedules recurring_schedules_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_schedules
    ADD CONSTRAINT recurring_schedules_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: recurring_schedules recurring_schedules_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_schedules
    ADD CONSTRAINT recurring_schedules_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;


--
-- Name: recurring_schedules recurring_schedules_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_schedules
    ADD CONSTRAINT recurring_schedules_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: report_shares report_shares_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_shares
    ADD CONSTRAINT report_shares_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: report_shares report_shares_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_shares
    ADD CONSTRAINT report_shares_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: report_shares report_shares_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_shares
    ADD CONSTRAINT report_shares_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: sales_discovery_tickets sales_discovery_tickets_generated_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_discovery_tickets
    ADD CONSTRAINT sales_discovery_tickets_generated_voucher_id_fkey FOREIGN KEY (generated_voucher_id) REFERENCES public.vouchers(id) ON DELETE SET NULL;


--
-- Name: sales_discovery_tickets sales_discovery_tickets_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_discovery_tickets
    ADD CONSTRAINT sales_discovery_tickets_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: sales_discovery_tickets sales_discovery_tickets_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_discovery_tickets
    ADD CONSTRAINT sales_discovery_tickets_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.bank_transactions(id) ON DELETE CASCADE;


--
-- Name: staff_assignments staff_assignments_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assignments
    ADD CONSTRAINT staff_assignments_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.firm_clients(id) ON DELETE CASCADE;


--
-- Name: staff_assignments staff_assignments_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assignments
    ADD CONSTRAINT staff_assignments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: staff_assignments staff_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assignments
    ADD CONSTRAINT staff_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tally_connectors tally_connectors_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_connectors
    ADD CONSTRAINT tally_connectors_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tally_connectors tally_connectors_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_connectors
    ADD CONSTRAINT tally_connectors_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: tally_masters tally_masters_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_masters
    ADD CONSTRAINT tally_masters_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tally_masters tally_masters_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_masters
    ADD CONSTRAINT tally_masters_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: tally_posting_logs tally_posting_logs_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_posting_logs
    ADD CONSTRAINT tally_posting_logs_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.import_batches(id) ON DELETE CASCADE;


--
-- Name: tally_posting_logs tally_posting_logs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_posting_logs
    ADD CONSTRAINT tally_posting_logs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: tally_posting_logs tally_posting_logs_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_posting_logs
    ADD CONSTRAINT tally_posting_logs_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.vouchers(id) ON DELETE CASCADE;


--
-- Name: task_comments task_comments_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.compliance_tasks(id) ON DELETE CASCADE;


--
-- Name: task_comments task_comments_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: task_comments task_comments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_favorite_reports user_favorite_reports_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorite_reports
    ADD CONSTRAINT user_favorite_reports_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: user_favorite_reports user_favorite_reports_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorite_reports
    ADD CONSTRAINT user_favorite_reports_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: user_favorite_reports user_favorite_reports_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorite_reports
    ADD CONSTRAINT user_favorite_reports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: users users_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: voucher_sequences voucher_sequences_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_sequences
    ADD CONSTRAINT voucher_sequences_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: voucher_sequences voucher_sequences_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_sequences
    ADD CONSTRAINT voucher_sequences_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: voucher_sequences voucher_sequences_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_sequences
    ADD CONSTRAINT voucher_sequences_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: vouchers vouchers_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vouchers
    ADD CONSTRAINT vouchers_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: vouchers vouchers_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vouchers
    ADD CONSTRAINT vouchers_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE RESTRICT;


--
-- Name: vouchers vouchers_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vouchers
    ADD CONSTRAINT vouchers_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE RESTRICT;


--
-- Name: vouchers vouchers_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vouchers
    ADD CONSTRAINT vouchers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: accounting_periods; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.accounting_periods ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: bank_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: bank_accounts bank_accounts_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY bank_accounts_tenant_isolation ON public.bank_accounts USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: bank_reconciliation_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bank_reconciliation_items ENABLE ROW LEVEL SECURITY;

--
-- Name: bank_reconciliation_items bank_reconciliation_items_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY bank_reconciliation_items_tenant_isolation ON public.bank_reconciliation_items USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: bank_statements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bank_statements ENABLE ROW LEVEL SECURITY;

--
-- Name: bank_statements bank_statements_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY bank_statements_tenant_isolation ON public.bank_statements USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: bank_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bank_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: bank_transactions bank_transactions_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY bank_transactions_tenant_isolation ON public.bank_transactions USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: branches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;

--
-- Name: client_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: client_credentials; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: client_document_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_document_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: client_job_role_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_job_role_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: client_services; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_services ENABLE ROW LEVEL SECURITY;

--
-- Name: client_team_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_team_members ENABLE ROW LEVEL SECURITY;

--
-- Name: collection_reminders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.collection_reminders ENABLE ROW LEVEL SECURITY;

--
-- Name: companies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;

--
-- Name: compliance_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.compliance_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: document_files; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.document_files ENABLE ROW LEVEL SECURITY;

--
-- Name: document_folders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.document_folders ENABLE ROW LEVEL SECURITY;

--
-- Name: document_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.document_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: financial_years; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.financial_years ENABLE ROW LEVEL SECURITY;

--
-- Name: firm_clients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.firm_clients ENABLE ROW LEVEL SECURITY;

--
-- Name: gateway_settlements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.gateway_settlements ENABLE ROW LEVEL SECURITY;

--
-- Name: import_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: import_batches import_batches_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY import_batches_tenant_isolation ON public.import_batches USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: import_rows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.import_rows ENABLE ROW LEVEL SECURITY;

--
-- Name: import_rows import_rows_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY import_rows_tenant_isolation ON public.import_rows USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: invoice_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_items invoice_items_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_items_tenant_isolation ON public.invoice_items USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices invoices_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_tenant_isolation ON public.invoices USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;

--
-- Name: items items_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY items_tenant_isolation ON public.items USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: job_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.job_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: journal_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ledger_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: ledgers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ledgers ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_dispatch_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_dispatch_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications notifications_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_tenant_isolation ON public.notifications USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: numbering_series; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.numbering_series ENABLE ROW LEVEL SECURITY;

--
-- Name: outbox; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.outbox ENABLE ROW LEVEL SECURITY;

--
-- Name: parties; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.parties ENABLE ROW LEVEL SECURITY;

--
-- Name: parties parties_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY parties_tenant_isolation ON public.parties USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: party_addresses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.party_addresses ENABLE ROW LEVEL SECURITY;

--
-- Name: party_ledger_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.party_ledger_links ENABLE ROW LEVEL SECURITY;

--
-- Name: party_registrations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.party_registrations ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_links ENABLE ROW LEVEL SECURITY;

--
-- Name: permission_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.permission_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_bill_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_bill_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_bills; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_bills ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_custom_fields; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_custom_fields ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_engagement_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_engagement_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_engagements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_engagements ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_job_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_job_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_job_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_job_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_labels; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_labels ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_notices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_notices ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_notification_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_notification_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_proposal_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_proposal_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_proposals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_proposals ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_reminder_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_reminder_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_time_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_time_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_schedules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recurring_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: report_shares; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.report_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_discovery_tickets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sales_discovery_tickets ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_discovery_tickets sales_discovery_tickets_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sales_discovery_tickets_tenant_isolation ON public.sales_discovery_tickets USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: service_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.service_types ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: tally_connectors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tally_connectors ENABLE ROW LEVEL SECURITY;

--
-- Name: tally_connectors tally_connectors_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tally_connectors_tenant_isolation ON public.tally_connectors USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: tally_masters; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tally_masters ENABLE ROW LEVEL SECURITY;

--
-- Name: tally_masters tally_masters_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tally_masters_tenant_isolation ON public.tally_masters USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: tally_posting_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tally_posting_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: tally_posting_logs tally_posting_logs_tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tally_posting_logs_tenant_isolation ON public.tally_posting_logs USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: task_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.task_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: team_invitations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.team_invitations ENABLE ROW LEVEL SECURITY;

--
-- Name: accounting_periods tenant_isolation_accounting_periods; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_accounting_periods ON public.accounting_periods USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: audit_logs tenant_isolation_audit_logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_audit_logs ON public.audit_logs USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: branches tenant_isolation_branches; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_branches ON public.branches USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: companies tenant_isolation_companies; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_companies ON public.companies USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: financial_years tenant_isolation_financial_years; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_financial_years ON public.financial_years USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: journal_entries tenant_isolation_journal_entries; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_journal_entries ON public.journal_entries USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: ledger_groups tenant_isolation_ledger_groups; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_ledger_groups ON public.ledger_groups USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: ledgers tenant_isolation_ledgers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_ledgers ON public.ledgers USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: outbox tenant_isolation_outbox; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_outbox ON public.outbox USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: client_contacts tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.client_contacts USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: client_credentials tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.client_credentials USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: client_document_requests tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.client_document_requests USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: client_job_role_assignments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.client_job_role_assignments USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: client_services tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.client_services USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: client_team_members tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.client_team_members USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: collection_reminders tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.collection_reminders USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: compliance_tasks tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.compliance_tasks USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: document_files tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.document_files USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: document_folders tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.document_folders USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: document_snapshots tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.document_snapshots USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: firm_clients tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.firm_clients USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: gateway_settlements tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.gateway_settlements USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: job_roles tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.job_roles USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: notification_dispatch_logs tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.notification_dispatch_logs USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: notification_settings tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.notification_settings USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: numbering_series tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.numbering_series USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: party_addresses tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.party_addresses USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: party_ledger_links tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.party_ledger_links USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: party_registrations tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.party_registrations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: payment_links tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.payment_links USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: permission_roles tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.permission_roles USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_bill_lines tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_bill_lines USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_bills tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_bills USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_custom_fields tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_custom_fields USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_engagement_templates tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_engagement_templates USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_engagements tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_engagements USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_job_comments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_job_comments USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_job_reviews tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_job_reviews USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_jobs tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_jobs USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_labels tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_labels USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_notices tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_notices USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_notification_rules tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_notification_rules USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_proposal_lines tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_proposal_lines USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_proposals tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_proposals USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_reminder_templates tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_reminder_templates USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: practice_time_entries tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.practice_time_entries USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: recurring_schedules tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.recurring_schedules USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: report_shares tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.report_shares USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: service_types tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.service_types USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: staff_assignments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_assignments USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: task_comments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.task_comments USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: team_invitations tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.team_invitations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: user_favorite_reports tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.user_favorite_reports USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: workflow_templates tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.workflow_templates USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: users tenant_isolation_users; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_users ON public.users USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: voucher_sequences tenant_isolation_voucher_sequences; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_voucher_sequences ON public.voucher_sequences USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: vouchers tenant_isolation_vouchers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_vouchers ON public.vouchers USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


--
-- Name: user_favorite_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_favorite_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

--
-- Name: voucher_sequences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.voucher_sequences ENABLE ROW LEVEL SECURITY;

--
-- Name: vouchers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vouchers ENABLE ROW LEVEL SECURITY;

--
-- Name: workflow_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workflow_templates ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--


--
-- PostgreSQL database dump
--


-- Dumped from database version 16.15 (Homebrew)
-- Dumped by pg_dump version 16.15 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.migrations (id, "timestamp", name) FROM stdin;
1	1730300000000	InitialSchemaAndInvariants1730300000000
2	1730400000000	TallyAndImportStaging1730400000000
3	1730500000000	BankReconciliationAndDiscovery1730500000000
4	1730600000000	PartyAndItemMastersAndInvoicing1730600000000
5	1730700000000	PracticeManagementAndClientPortal1730700000000
6	1730800000000	CollectionsAndRecurringInvoices1730800000000
7	1730900000000	InvoiceDocumentTypesAndCollectionsPromise1730900000000
8	1731000000000	LayeredSettingsAndDocumentSnapshots1731000000000
9	1731100000000	NumberingSeriesAndAllocations1731100000000
10	1731200000000	ChartOfAccountsMetadataAndProtection1731200000000
11	1731300000000	PartyMasterGstIntegrityAndSnapshots1731300000000
12	1731400000000	TenantRlsWithCheckAndAuditAppendOnly1731400000000
13	1731500000000	AuthSecurityDefinerHelpers1731500000000
15	1731600000000	TenantRlsCollectionsAndRemainingTables1731600000000
16	1731700000000	DocumentVaultAndStorage1731700000000
17	3601731800000	PracticeJobsWorkflowAndClient3601731800000
19	1731900000000	PracticePlatformV2Core1731900000000
21	1732000000000	PracticePlatformV2Phase21732000000000
24	1732100000000	TeamAndReviewEngine1732100000000
25	1732200000000	DropApprovalRequestsTable1732200000000
\.


--
-- Name: migrations_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.migrations_id_seq', 25, true);


--
-- PostgreSQL database dump complete
--


SET search_path = public;
SELECT setval(pg_get_serial_sequence('public.migrations','id'), (SELECT MAX(id) FROM public.migrations));
