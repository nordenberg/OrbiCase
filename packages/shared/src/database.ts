// Justeringar av de genererade typerna (database.types.ts skrivs över av `pnpm db:types`).
import type { Database as Generated } from "./database.types";

export type { Json } from "./database.types";

type Tables = Generated["public"]["Tables"];
type Cases = Tables["cases"];

// cases.root_case_id och cases.access_mode fylls av triggern cases_before_insert
// (från föräldern) och ska inte skickas av klienten vid insert.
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
