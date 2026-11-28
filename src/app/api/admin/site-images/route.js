import { withAdminRoute } from "@/lib/withAdminRoute";
import {
  SiteMediaError,
  getSiteMedia,
  prepareSiteImage,
  publishSiteImage,
  removeSiteImage,
} from "@/lib/siteMediaAdmin";

function siteMediaResponse(request, action) {
  return withAdminRoute(request, async () => {
    try {
      return Response.json(await action());
    } catch (error) {
      if (error instanceof SiteMediaError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      console.error("Site images request failed:", error);
      return Response.json({ error: "Unable to manage site images. Try again." }, { status: 500 });
    }
  });
}

export function GET(request) {
  return siteMediaResponse(request, getSiteMedia);
}

export function POST(request) {
  return siteMediaResponse(request, async () => {
    const body = await request.json().catch(() => null);
    switch (body?.action) {
      case "prepare":
        return prepareSiteImage(body);
      case "publish":
        return publishSiteImage(body.uploadId);
      case "remove":
        return removeSiteImage(body);
      default:
        throw new SiteMediaError("Invalid site image action.", 400);
    }
  });
}
