import { handle } from "../server/vercel-api.mjs";

export default function handler(req, res) {
  const url = String(req.url || "");
  const lawn = url.includes("/lawn") || /[?&]lawn=1(?:&|$)/.test(url) || req.query?.lawn === "1";
  return handle(req, res, lawn ? "me/lawn" : "me");
}
