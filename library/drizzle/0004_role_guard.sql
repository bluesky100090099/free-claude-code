-- Administrator privileges can only be granted or removed by the provisioning command
-- (scripts/admin.ts), which sets the transaction-local flag app.role_change = 'allowed'.
-- Any other INSERT of a non-reader or UPDATE of users.role is rejected by the database,
-- whatever the application code does.
CREATE OR REPLACE FUNCTION protect_user_role() RETURNS trigger AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.role <> 'reader') OR (TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role) THEN
    IF coalesce(current_setting('app.role_change', true), '') <> 'allowed' THEN
      RAISE EXCEPTION 'users.role can only be changed with the admin provisioning command'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS users_role_guard ON users;
--> statement-breakpoint
CREATE TRIGGER users_role_guard BEFORE INSERT OR UPDATE OF role ON users
  FOR EACH ROW EXECUTE FUNCTION protect_user_role();
