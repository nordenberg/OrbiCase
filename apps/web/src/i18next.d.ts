// Type-safe translation keys: t("thread.reply") is checked against the Swedish source catalog.
import "i18next";
import type { catalogs } from "@orbicase/shared";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof catalogs.sv };
  }
}
