"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { adminFetch } from "@/lib/adminFetch";
import { validateImageUpload, ALLOWED_IMAGE_MIME_TYPES } from "@/lib/imageUpload";
import { MAX_SITE_IMAGE_BYTES } from "@/lib/siteMedia";

const API = "/api/admin/site-images";

async function siteImagesRequest(body) {
  const response = await adminFetch(
    API,
    body ? { method: "POST", body: JSON.stringify(body) } : undefined,
  );
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error || "Unable to manage site images.");
  }
  return data;
}

function SiteImageCard({ label, asset, inputId, canRemove, disabled, onUpload, onRemove }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex aspect-video items-center justify-center bg-muted">
        {asset ? (
          <img
            src={asset.url}
            alt={label}
            className="h-full w-full object-contain"
            loading="lazy"
          />
        ) : (
          <p className="px-4 text-center text-sm text-muted-foreground">
            {canRemove ? "No slide uploaded" : "No custom image"}
          </p>
        )}
      </div>
      <div className="space-y-3 p-4">
        <h3 className="font-medium">{label}</h3>
        <div className="flex flex-wrap gap-2">
          <label
            htmlFor={inputId}
            className="inline-flex min-h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-accent focus-within:ring-2 focus-within:ring-ring has-[:disabled]:opacity-50"
          >
            {asset ? "Replace image" : "Upload image"}
            <input
              id={inputId}
              type="file"
              accept={[...ALLOWED_IMAGE_MIME_TYPES].join(",")}
              className="sr-only"
              aria-label={`${asset ? "Replace" : "Upload"} ${label}`}
              disabled={disabled}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) onUpload(file);
              }}
            />
          </label>
          {asset && canRemove && (
            <Button variant="outline" size="sm" disabled={disabled} onClick={onRemove}>
              Remove
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

export default function SiteImagesPage() {
  const [media, setMedia] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    siteImagesRequest()
      .then((data) => { if (active) setMedia(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  async function updateImage(target, label, file) {
    setBusy(true);
    setError("");
    setNotice(file ? `Uploading ${label}…` : `Removing ${label}…`);
    try {
      if (file) {
        validateImageUpload(file, MAX_SITE_IMAGE_BYTES);
        const { uploadId, endpoint, fields } = await siteImagesRequest({
          action: "prepare",
          ...target,
        });
        const form = new FormData();
        for (const [name, value] of Object.entries(fields)) form.append(name, value);
        form.append("file", file);
        const upload = await fetch(endpoint, { method: "POST", body: form });
        if (!upload.ok) {
          const details = await upload.json().catch(() => null);
          throw new Error(details?.error?.message || "Cloudinary could not upload the image.");
        }
        await siteImagesRequest({ action: "publish", uploadId });
      } else {
        await siteImagesRequest({ action: "remove", ...target });
      }
      try {
        setMedia(await siteImagesRequest());
        setNotice(`${label} ${file ? "updated" : "removed"}.`);
      } catch {
        setNotice(`${label} ${file ? "updated" : "removed"}. Refresh this page to see the change.`);
      }
    } catch (err) {
      setNotice("");
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function renderImage(label, inputId, target, asset, canRemove) {
    const current = { ...target, expectedUploadId: asset?.uploadId ?? null };
    return (
      <SiteImageCard
        key={inputId}
        label={label}
        inputId={inputId}
        asset={asset}
        canRemove={canRemove}
        disabled={busy}
        onUpload={(file) => updateImage(current, label, file)}
        onRemove={() => {
          const question = asset.uploadId
            ? `Remove ${label} from the website and delete its upload?`
            : `Remove ${label} from the slideshow?`;
          if (window.confirm(question)) updateImage(current, label);
        }}
      />
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Homepage &amp; Covers</h1>
        <p className="text-sm text-muted-foreground">
          Upload JPEG, PNG, WebP, AVIF or GIF files up to 10 MB each.
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {media?.cleanupPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Some old uploads are awaiting deletion. Cleanup retries when you open this page.
        </p>
      )}
      {!media && !error && <p role="status">Loading site images…</p>}
      {media && (
        <>
          <section className="space-y-4">
            <h2 className="text-lg font-semibold">Homepage slideshow</h2>
            <p className="text-sm text-muted-foreground">
              Upload up to four photos. The homepage starts with the first filled position and changes slides every five seconds.
            </p>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {media.slides.map((asset, index) => {
                const slot = index + 1;
                return renderImage(`Slide ${slot}`, `slide-${slot}`, { slot }, asset, true);
              })}
            </div>
          </section>
          <section className="space-y-4">
            <h2 className="text-lg font-semibold">Category covers</h2>
            {media.categories.length ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {media.categories.map(({ id, name, cover }) =>
                  renderImage(name, `cover-${id}`, { categoryId: id }, cover, Boolean(cover?.uploadId)),
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Add a category from the dashboard to upload its cover.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
