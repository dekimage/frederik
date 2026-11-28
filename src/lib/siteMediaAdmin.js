import { randomUUID } from "node:crypto";
import { firestore, FieldValue } from "@/app/firebaseAdmin";
import { sortCatalog } from "@/lib/catalog";
import {
  destroyCloudinaryByPublicId,
  getUploadedSiteImage,
  signSiteImageUpload,
  siteImagePublicId,
} from "@/lib/cloudinaryMedia";
import {
  HERO_SLIDE_COUNT,
  MAX_SITE_IMAGE_BYTES,
  SITE_IMAGE_FORMATS,
  heroSlideAt,
} from "@/lib/siteMedia";

const homepage = firestore.collection("shopConfig").doc("homepage");
const categories = firestore.collection("categories");
const uploads = firestore.collection("siteImageUploads");
const UPLOAD_WINDOW_MS = 30 * 60 * 1000;
const ABANDONED_UPLOAD_CLEANUP_MS = 65 * 60 * 1000;
const isUploadId = (id) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);

export class SiteMediaError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function targetRef({ categoryId, slot }) {
  if (Number.isInteger(slot) && slot >= 1 && slot <= HERO_SLIDE_COUNT) {
    return homepage;
  }
  if (typeof categoryId === "string" && /^[^/]{1,1500}$/.test(categoryId) && ![".", ".."].includes(categoryId)) {
    return categories.doc(categoryId);
  }
  throw new SiteMediaError("Choose a slideshow position or category.", 400);
}

function currentUpload(snapshot, slot) {
  if (!slot && !snapshot.exists) {
    throw new SiteMediaError("Category no longer exists.", 404);
  }
  const data = snapshot.data();
  const asset = slot ? data?.heroSlides?.[slot] : data?.coverAsset;
  return asset?.uploadId ?? null;
}

function assertCurrentUpload(id, expectedUploadId) {
  if (id !== expectedUploadId) {
    throw new SiteMediaError("This image changed in another session. Refresh the page and try again.", 409);
  }
}

function retireUpload(transaction, id) {
  if (isUploadId(id)) {
    transaction.set(uploads.doc(id), {
      state: "retired",
      cleanupAt: new Date(),
    }, { merge: true });
  }
}

async function cleanUpload(id) {
  if (!isUploadId(id)) return true;
  try {
    const result = await destroyCloudinaryByPublicId(siteImagePublicId(id));
    if (!["ok", "not found"].includes(result?.result)) {
      throw new Error("Cloudinary did not confirm deletion.");
    }
    await uploads.doc(id).delete();
    return true;
  } catch (error) {
    console.error("Site image cleanup pending:", id, error);
    return false;
  }
}

export async function getSiteMedia() {
  const [page, legacy, rows, due] = await Promise.all([
    homepage.get(),
    firestore.collection("images").doc("hero").get(),
    categories.get(),
    uploads.where("cleanupAt", "<=", new Date()).limit(10).get(),
  ]);
  const cleanupResults = await Promise.all(due.docs.map((doc) => cleanUpload(doc.id)));
  const slides = page.data()?.heroSlides;
  const legacyUrl = legacy.data()?.url;
  return {
    slides: Array.from({ length: HERO_SLIDE_COUNT }, (_, index) =>
      heroSlideAt(slides, legacyUrl, index + 1),
    ),
    categories: sortCatalog(rows.docs.map((doc) => {
      const { name, index, image, coverAsset } = doc.data();
      return {
        id: doc.id,
        name,
        index,
        cover: coverAsset ?? (image ? { url: image } : null),
      };
    })),
    cleanupPending: cleanupResults.includes(false),
  };
}

export async function prepareSiteImage({ slot, categoryId, expectedUploadId }) {
  const target = slot == null ? { categoryId } : { slot };
  const ref = targetRef(target);
  const snapshot = await ref.get();
  assertCurrentUpload(currentUpload(snapshot, target.slot), expectedUploadId);

  const uploadId = randomUUID();
  const now = Date.now();
  const signed = signSiteImageUpload(uploadId, Math.floor(now / 1000));
  await uploads.doc(uploadId).create({
    ...target,
    expectedUploadId,
    state: "pending",
    publishUntil: now + UPLOAD_WINDOW_MS,
    cleanupAt: new Date(now + ABANDONED_UPLOAD_CLEANUP_MS),
  });
  return { uploadId, ...signed };
}

export async function publishSiteImage(uploadId) {
  if (!isUploadId(uploadId)) {
    throw new SiteMediaError("Invalid upload.", 400);
  }
  const uploadRef = uploads.doc(uploadId);
  const upload = (await uploadRef.get()).data();
  if (upload?.state === "active") return { asset: upload.asset };
  if (upload?.state !== "pending" || upload.publishUntil <= Date.now()) {
    throw new SiteMediaError("This upload has expired. Select the file again.", 409);
  }

  let resource;
  try {
    resource = await getUploadedSiteImage(uploadId);
  } catch (error) {
    if (Number(error.http_code ?? error.error?.http_code) === 404) {
      throw new SiteMediaError("The uploaded file was not found. Try uploading it again.", 409);
    }
    throw error;
  }
  if (resource.public_id !== siteImagePublicId(uploadId) ||
      !resource.secure_url || !SITE_IMAGE_FORMATS.includes(resource.format) ||
      !Number.isFinite(resource.bytes) || resource.bytes <= 0 ||
      resource.bytes > MAX_SITE_IMAGE_BYTES) {
    throw new SiteMediaError("Upload a supported image of 10 MB or less.", 400);
  }
  const asset = { uploadId, url: resource.secure_url };
  const ref = targetRef(upload);
  const retired = await firestore.runTransaction(async (transaction) => {
    const [uploadSnapshot, snapshot] = await Promise.all([
      transaction.get(uploadRef),
      transaction.get(ref),
    ]);
    const latest = uploadSnapshot.data();
    if (latest?.state === "active") return null;
    if (latest?.state !== "pending" || latest.publishUntil <= Date.now()) {
      throw new SiteMediaError("This upload has expired. Select the file again.", 409);
    }
    const oldId = currentUpload(snapshot, upload.slot);
    assertCurrentUpload(oldId, upload.expectedUploadId);
    if (upload.slot) {
      transaction.set(ref, { heroSlides: { [upload.slot]: asset } }, { merge: true });
    } else {
      transaction.update(ref, { coverAsset: asset });
    }
    transaction.update(uploadRef, { state: "active", asset, cleanupAt: FieldValue.delete() });
    retireUpload(transaction, oldId);
    return oldId;
  });
  return { asset, cleanupPending: !(await cleanUpload(retired)) };
}

export async function removeSiteImage({ slot, categoryId, expectedUploadId }) {
  const target = slot == null ? { categoryId } : { slot };
  const ref = targetRef(target);
  const retired = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const oldId = currentUpload(snapshot, target.slot);
    assertCurrentUpload(oldId, expectedUploadId);
    if (target.slot) {
      transaction.set(ref, { heroSlides: { [target.slot]: null } }, { merge: true });
    } else {
      transaction.update(ref, { coverAsset: FieldValue.delete() });
    }
    retireUpload(transaction, oldId);
    return oldId;
  });
  return { cleanupPending: !(await cleanUpload(retired)) };
}

export async function deleteCategoryWithCover(ref) {
  const retired = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const oldId = snapshot.data()?.coverAsset?.uploadId;
    retireUpload(transaction, oldId);
    transaction.delete(ref);
    return oldId;
  });
  return cleanUpload(retired);
}
