import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    role: text("role", { enum: ["viewer", "author", "reviewer", "admin"] }).notNull(),
});

export const documents = sqliteTable("documents", {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["draft", "submitted", "approved", "rejected", "published", "archived"] }).notNull().default("draft"),
    authorId: text("author_id").notNull().references(() => users.id),
    version: integer("version").notNull().default(1),
    updatedAt: integer("updated_at").notNull(), // Unix timestamp millisecond integer
});

export const auditLogs = sqliteTable("audit_logs", {
    id: text("id").primaryKey(),
    documentId: text("document_id").references(() => documents.id),
    actorId: text("actor_id").notNull().references(() => users.id),
    action: text("action", { enum: ["create", "edit", "submit", "approve", "reject", "publish", "archive"] }).notNull(),
    comment: text("comment"),
    prevStatus: text("prev_status", { enum: ["draft", "submitted", "approved", "rejected", "published", "archived"] }),
    nextStatus: text("next_status", { enum: ["draft", "submitted", "approved", "rejected", "published", "archived"] }),
    timestamp: integer("timestamp").notNull(), // Unix timestamp millisecond integer
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Document = typeof documents.$inferSelect;
export type NewDocument = typeof documents.$inferInsert;
export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
