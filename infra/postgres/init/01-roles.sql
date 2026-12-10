-- Local development roles. Production roles are created by your DBA with real passwords.
CREATE ROLE venue_owner LOGIN PASSWORD 'owner_pw';
CREATE ROLE venue_app LOGIN PASSWORD 'app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER DATABASE venue OWNER TO venue_owner;
\connect venue
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER SCHEMA public OWNER TO venue_owner;
