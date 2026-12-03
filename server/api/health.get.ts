export default defineEventHandler((event) => {
  setResponseHeader(event, "Cache-Control", "no-store");

  return {
    status: "ok",
    revision: process.env.APP_REVISION || "dev",
  };
});
