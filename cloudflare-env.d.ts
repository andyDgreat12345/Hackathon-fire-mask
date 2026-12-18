declare namespace Cloudflare {
  interface Env {
    FIREMASK_V2_READ_SECRET?: string;
    FIREMASK_V2_ADMIN_SECRET?: string;
    FIREMASK_V2_OPERATOR_EMAIL?: string;
    FIREMASK_V2_EXERCISE_SECRET?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
