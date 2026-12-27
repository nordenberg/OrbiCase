"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Avatar, Card } from "@/components/ui";
import { useErrorText } from "@/lib/i18n";
import { toProfilePhoto } from "@/lib/photo";
import { useMyProfile, usePhotoUrls, useSaveMyName, useSetMyPhoto, type MyProfile } from "@/lib/queries";

const INPUT = "w-full rounded-md border border-zinc-300 px-2 py-1 text-sm";

/** My name and photo (3.I, 0048): what others see. The photo is shrunk to a small WebP first. */
export function ProfileCard({ me }: { me: string | null | undefined }) {
  const { t } = useTranslation();
  const profile = useMyProfile(me);
  return (
    <Card title={t("profile.title")} className="mt-6">
      {profile.isSuccess && <ProfileForm key={me ?? ""} me={me} p={profile.data} />}
    </Card>
  );
}

function ProfileForm({ me, p }: { me: string | null | undefined; p: MyProfile | null }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const saveName = useSaveMyName(me);
  const setPhoto = useSetMyPhoto(me);
  // Until the names are set, suggest them from the current name.
  const [suggestFirst, ...rest] = (p?.display_name ?? "").split(" ");
  const [first, setFirst] = useState(p?.first_name ?? (p?.last_name ? "" : suggestFirst ?? ""));
  const [last, setLast] = useState(p?.last_name ?? (p?.first_name ? "" : rest.join(" ")));
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const url = usePhotoUrls([p?.avatar_path]).data?.[p?.avatar_path ?? ""];
  const name = [first, last].join(" ").trim() || (p?.display_name ?? "");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    saveName.mutate({ first, last }, { onSuccess: () => setSaved(true) });
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      setPhoto.mutate(await toProfilePhoto(f), { onSettled: () => setBusy(false) });
    } catch {
      setBusy(false);
    }
    if (file.current) file.current.value = "";
  };

  return (
    <div className="space-y-4 text-sm">
      <p className="text-zinc-500">{t("profile.help")}</p>
      <div className="flex items-center gap-3">
        <Avatar name={name || "?"} src={url} size="lg" />
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => file.current?.click()} disabled={busy || setPhoto.isPending}
            className="rounded-md border border-zinc-300 bg-white px-3 py-1 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-40">
            {p?.avatar_path ? t("profile.changePhoto") : t("profile.addPhoto")}
          </button>
          {p?.avatar_path && (
            <button type="button" onClick={() => setPhoto.mutate(null)} disabled={setPhoto.isPending}
              className="text-xs text-zinc-500 hover:text-red-700">{t("profile.removePhoto")}</button>
          )}
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
            onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
      </div>
      {setPhoto.isError && <p className="text-xs text-red-600">{errorText(setPhoto.error)}</p>}
      <form onSubmit={submit} className="grid max-w-md grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-xs text-zinc-500">{t("profile.firstName")}</span>
          <input value={first} onChange={(e) => { setFirst(e.target.value); setSaved(false); }} maxLength={100} className={INPUT} autoComplete="given-name" />
        </label>
        <label className="space-y-1">
          <span className="text-xs text-zinc-500">{t("profile.lastName")}</span>
          <input value={last} onChange={(e) => { setLast(e.target.value); setSaved(false); }} maxLength={100} className={INPUT} autoComplete="family-name" />
        </label>
        <div className="col-span-2 flex items-center gap-3">
          <button type="submit" disabled={!first.trim() && !last.trim() || saveName.isPending}
            className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
            {t("common.save")}
          </button>
          {saved && <span className="text-xs text-emerald-700">{t("profile.saved")}</span>}
        </div>
      </form>
      {saveName.isError && <p className="text-xs text-red-600">{errorText(saveName.error)}</p>}
    </div>
  );
}
