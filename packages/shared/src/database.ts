// Adjustments to the generated types (database.types.ts is overwritten by `pnpm db:types`).
import type { Database as Generated } from "./database.types";

export type { Json } from "./database.types";

type Tables = Generated["public"]["Tables"];
type Cases = Tables["cases"];

// cases.root_case_id and cases.access_mode are filled by the cases_before_insert trigger
// (from the parent) and are not sent by the client on insert.
type CasesInsert = Omit<Cases["Insert"], "root_case_id" | "access_mode"> & {
  access_mode?: "inherit" | "org" | "owners";
};

export type Database = Omit<Generated, "public"> & {
  public: Omit<Generated["public"], "Tables"> & {
    Tables: Omit<Tables, "cases"> & {
      cases: Omit<Cases, "Insert"> & { Insert: CasesInsert };
    };
  };
};
