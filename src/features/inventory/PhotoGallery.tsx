import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type QueryKey } from "@tanstack/react-query";
import { ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { fileUrl } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import type { FileRecord } from "@/lib/types";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, EmptyState, useDisclosure, useMutate } from "./shared";

/** Photo grid with upload and delete (shared by trailers and models). */
export function PhotoGallery({ photos, canEdit, upload, remove, invalidate }: {
  photos: FileRecord[]; canEdit: boolean;
  upload: (file: File) => Promise<unknown>; remove: (fileId: string) => Promise<unknown>; invalidate: QueryKey[];
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const confirm = useDisclosure<FileRecord>();
  const [big, setBig] = useState<FileRecord | null>(null);

  const del = useMutate((id: string) => remove(id), {
    invalidate, success: t("common.deleted"), onSuccess: () => confirm.hide(),
  });

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      for (const f of Array.from(files)) {
        try {
          await upload(f);
          toast.success(t("inv.photos.added"));
        } catch (e) {
          toast.error(`${f.name} : ${errorMessage(e, t)}`);
        }
      }
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-4">
      {canEdit && (
        <div>
          <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => void onFiles(e.target.files)} />
          <Button variant="outline" onClick={() => input.current?.click()} disabled={busy}>
            <ImagePlus />{busy ? t("inv.photos.uploading") : t("inv.photos.add")}
          </Button>
        </div>
      )}
      {photos.length === 0 ? <EmptyState text={t("inv.photos.empty")} /> : (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {photos.map((p, i) => (
            <li key={p.id} className="group relative overflow-hidden rounded-md border bg-muted">
              <button type="button" className="block aspect-[4/3] w-full" onClick={() => setBig(p)}>
                <img src={fileUrl(p.id)} alt={t("inv.photos.alt", { n: i + 1 })} loading="lazy" className="size-full object-cover" />
              </button>
              {canEdit && (
                <Button
                  variant="destructive" size="icon-sm" className="absolute right-2 top-2 opacity-90 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                  aria-label={t("common.delete")} onClick={() => confirm.show(p)}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {big && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/80 p-4" role="dialog" aria-modal="true" onClick={() => setBig(null)}>
          <img src={fileUrl(big.id)} alt={big.originalName} className="max-h-full max-w-full rounded-md" />
        </div>
      )}
      <ConfirmDialog
        open={confirm.open} onOpenChange={(o) => !o && confirm.hide()} title={t("inv.photos.deleteTitle")}
        description={t("inv.photos.deleteText")} pending={del.isPending}
        onConfirm={() => confirm.value && del.mutate(confirm.value.id)}
      />
    </div>
  );
}
