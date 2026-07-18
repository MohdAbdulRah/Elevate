"use server";

import { db } from "../db";
import { users, documents, auditLogs, User, Document, AuditLog } from "../db/schema";
import { eq, and, or, desc } from "drizzle-orm";
import { randomUUID } from "crypto";

// Helper to authenticate and verify user role
function checkAuthSync(userId: string): User {
    if (!userId) {
        throw new Error("UNAUTHENTICATED: Authentication is required.");
    }
    const user = db.select().from(users).where(eq(users.id, userId)).get();
    if (!user) {
        throw new Error("UNAUTHENTICATED: Seeded user not found in database.");
    }
    return user;
}

// 1. Fetch available documents based on role permissions
export async function getDocuments(userId: string) {
    try {
        const user = checkAuthSync(userId);
        const role = user.role;

        let docs: Document[] = [];

        if (role === "viewer") {
            // Viewers can ONLY see published documents
            docs = db
                .select()
                .from(documents)
                .where(eq(documents.status, "published"))
                .all();
        } else if (role === "author") {
            // Authors can see their own documents or other published documents
            docs = db
                .select()
                .from(documents)
                .where(
                    or(
                        eq(documents.authorId, userId),
                        eq(documents.status, "published")
                    )
                )
                .all();
        } else if (role === "reviewer") {
            // Reviewers can see submitted, approved, published, or archived documents
            docs = db
                .select()
                .from(documents)
                .where(
                    or(
                        eq(documents.status, "submitted"),
                        eq(documents.status, "approved"),
                        eq(documents.status, "published"),
                        eq(documents.status, "archived"),
                        eq(documents.authorId, userId)
                    )
                )
                .all();
        } else if (role === "admin") {
            // Admins can see EVERYTHING
            docs = db.select().from(documents).all();
        }

        // Attach author names to the documents list
        const results = [];
        for (const doc of docs) {
            const author = db.select().from(users).where(eq(users.id, doc.authorId)).get();
            results.push({
                ...doc,
                authorName: author ? author.name : "Unknown",
            });
        }

        // Sort: updated newest first
        return results.sort((a, b) => b.updatedAt - a.updatedAt);
    } catch (error: any) {
        throw new Error(error.message);
    }
}

// 2. Fetch audit logs for a document
export async function getDocumentHistory(docId: string, userId: string) {
    try {
        const user = checkAuthSync(userId);

        // First retrieve document to check permissions
        const doc = db.select().from(documents).where(eq(documents.id, docId)).get();
        if (!doc) {
            throw new Error("NOT_FOUND: Document not found.");
        }

        // Permission check: Viewers can only view logs for published documents
        if (user.role === "viewer" && doc.status !== "published") {
            throw new Error("UNAUTHORIZED: Viewers cannot see history of non-published documents.");
        }
        // Authors can only view logs of their own documents or other published documents
        if (user.role === "author" && doc.authorId !== userId && doc.status !== "published") {
            throw new Error("UNAUTHORIZED: Authors cannot see history of documents owned by others unless published.");
        }

        const logs = db
            .select()
            .from(auditLogs)
            .where(eq(auditLogs.documentId, docId))
            .orderBy(desc(auditLogs.timestamp))
            .all();

        const results = [];
        for (const log of logs) {
            const actor = db.select().from(users).where(eq(users.id, log.actorId)).get();
            results.push({
                ...log,
                actorName: actor ? actor.name : "Unknown",
                actorRole: actor ? actor.role : "Unknown",
            });
        }

        return results;
    } catch (error: any) {
        throw new Error(error.message);
    }
}

// 3. Create a Document (Author only)
export async function createDocument(userId: string, title: string, body: string) {
    try {
        const user = checkAuthSync(userId);

        if (user.role !== "author") {
            throw new Error("UNAUTHORIZED: Only authors are allowed to create documents.");
        }

        const cleanTitle = title.trim();
        const cleanBody = body.trim();

        if (!cleanTitle || !cleanBody) {
            throw new Error("VALIDATION_ERROR: Document title and body cannot be empty.");
        }

        const docId = randomUUID();
        const timestamp = Date.now();

        db.transaction((tx) => {
            // 1. Insert Document in DRAFT state
            tx.insert(documents).values({
                id: docId,
                title: cleanTitle,
                body: cleanBody,
                status: "draft",
                authorId: userId,
                version: 1,
                updatedAt: timestamp,
            }).run();

            // 2. Insert Audit Event - state transitions share same transaction
            tx.insert(auditLogs).values({
                id: randomUUID(),
                documentId: docId,
                actorId: userId,
                action: "create",
                comment: "Document created as draft",
                prevStatus: null,
                nextStatus: "draft",
                timestamp,
            }).run();
        });

        return { success: true, docId };
    } catch (error: any) {
        throw new Error(error.message);
    }
}

// 4. Edit a Document (Author owner only, state: draft | rejected)
export async function editDocument(
    userId: string,
    docId: string,
    expectedVersion: number,
    title: string,
    body: string
) {
    try {
        const user = checkAuthSync(userId);

        if (user.role !== "author") {
            throw new Error("UNAUTHORIZED: Only authors are allowed to edit draft documents.");
        }

        const cleanTitle = title.trim();
        const cleanBody = body.trim();

        if (!cleanTitle || !cleanBody) {
            throw new Error("VALIDATION_ERROR: Document title and body cannot be empty.");
        }

        const timestamp = Date.now();

        return db.transaction((tx) => {
            // Fetch target document
            const doc = tx.select().from(documents).where(eq(documents.id, docId)).get();
            if (!doc) {
                throw new Error("NOT_FOUND: Document not found.");
            }

            // Check owner permission
            if (doc.authorId !== userId) {
                throw new Error("UNAUTHORIZED: You can only edit your own documents.");
            }

            // Check state allows edit
            if (doc.status !== "draft" && doc.status !== "rejected") {
                throw new Error(`INVALID_TRANSITION: Cannot edit document in status: ${doc.status}.`);
            }

            // Optimistic concurrency control check (and execute synchronously using .all())
            const result = tx
                .update(documents)
                .set({
                    title: cleanTitle,
                    body: cleanBody,
                    version: doc.version + 1,
                    updatedAt: timestamp,
                })
                .where(
                    and(
                        eq(documents.id, docId),
                        eq(documents.version, expectedVersion)
                    )
                )
                .returning()
                .all();

            if (result.length === 0) {
                throw new Error(
                    "STALE_UPDATE_ERROR: The document has been updated by another session. Please reload and try again."
                );
            }

            // Create Audit event
            tx.insert(auditLogs).values({
                id: randomUUID(),
                documentId: docId,
                actorId: userId,
                action: "edit",
                comment: "Document content updated",
                prevStatus: doc.status,
                nextStatus: doc.status,
                timestamp,
            }).run();

            return { success: true };
        });
    } catch (error: any) {
        throw new Error(error.message);
    }
}

// 5. Submit Document for Review (Author owner only, state: draft | rejected)
export async function submitDocument(userId: string, docId: string, expectedVersion: number) {
    try {
        const user = checkAuthSync(userId);

        if (user.role !== "author") {
            throw new Error("UNAUTHORIZED: Only authors are allowed to submit documents.");
        }

        const timestamp = Date.now();

        return db.transaction((tx) => {
            const doc = tx.select().from(documents).where(eq(documents.id, docId)).get();
            if (!doc) {
                throw new Error("NOT_FOUND: Document not found.");
            }

            if (doc.authorId !== userId) {
                throw new Error("UNAUTHORIZED: You can only submit your own documents.");
            }

            if (doc.status !== "draft" && doc.status !== "rejected") {
                throw new Error(`INVALID_TRANSITION: Cannot submit document in status: ${doc.status}.`);
            }

            // Optimistic update status: draft/rejected -> submitted
            const result = tx
                .update(documents)
                .set({
                    status: "submitted",
                    version: doc.version + 1,
                    updatedAt: timestamp,
                })
                .where(
                    and(
                        eq(documents.id, docId),
                        eq(documents.version, expectedVersion)
                    )
                )
                .returning()
                .all();

            if (result.length === 0) {
                throw new Error(
                    "STALE_UPDATE_ERROR: The document has been transition-updated by another session. Please reload."
                );
            }

            // Audit transition
            tx.insert(auditLogs).values({
                id: randomUUID(),
                documentId: docId,
                actorId: userId,
                action: "submit",
                comment: "Submitted for review queue",
                prevStatus: doc.status,
                nextStatus: "submitted",
                timestamp,
            }).run();

            return { success: true };
        });
    } catch (error: any) {
        throw new Error(error.message);
    }
}

// 6. Review/Evaluate submitted document (Reviewer only, can approve or reject, cannot evaluate own)
export async function reviewDocument(
    userId: string,
    docId: string,
    expectedVersion: number,
    action: "approve" | "reject",
    comment?: string
) {
    try {
        const user = checkAuthSync(userId);

        if (user.role !== "reviewer") {
            throw new Error("UNAUTHORIZED: Only reviewers can approve/reject submitted documents.");
        }

        if (action === "reject" && (!comment || !comment.trim())) {
            throw new Error("VALIDATION_ERROR: A rejection comment must be provided.");
        }

        const cleanComment = comment ? comment.trim() : "";
        const timestamp = Date.now();
        const nextStatus = action === "approve" ? "approved" : "rejected";

        return db.transaction((tx) => {
            const doc = tx.select().from(documents).where(eq(documents.id, docId)).get();
            if (!doc) {
                throw new Error("NOT_FOUND: Document not found.");
            }

            // Reviewer cannot evaluate their own draft!
            if (doc.authorId === userId) {
                throw new Error("UNAUTHORIZED: Reviewer cannot approve or reject their own document.");
            }

            if (doc.status !== "submitted") {
                throw new Error(`INVALID_TRANSITION: Cannot evaluate document in status: ${doc.status}.`);
            }

            // Optimistic update
            const result = tx
                .update(documents)
                .set({
                    status: nextStatus,
                    version: doc.version + 1,
                    updatedAt: timestamp,
                })
                .where(
                    and(
                        eq(documents.id, docId),
                        eq(documents.version, expectedVersion)
                    )
                )
                .returning()
                .all();

            if (result.length === 0) {
                throw new Error(
                    "STALE_UPDATE_ERROR: The document has been evaluated or changed. Please reload."
                );
            }

            // Audit transition
            tx.insert(auditLogs).values({
                id: randomUUID(),
                documentId: docId,
                actorId: userId,
                action: action,
                comment: action === "reject" ? cleanComment : "Document approved",
                prevStatus: "submitted",
                nextStatus: nextStatus,
                timestamp,
            }).run();

            return { success: true };
        });
    } catch (error: any) {
        throw new Error(error.message);
    }
}

// 7. Publish Approved Document (Reviewer or Admin, state: approved)
export async function publishDocument(userId: string, docId: string, expectedVersion: number) {
    try {
        const user = checkAuthSync(userId);

        if (user.role !== "reviewer" && user.role !== "admin") {
            throw new Error("UNAUTHORIZED: Only reviewers and admins are allowed to publish documents.");
        }

        const timestamp = Date.now();

        return db.transaction((tx) => {
            const doc = tx.select().from(documents).where(eq(documents.id, docId)).get();
            if (!doc) {
                throw new Error("NOT_FOUND: Document not found.");
            }

            if (doc.status !== "approved") {
                throw new Error(`INVALID_TRANSITION: Cannot publish document in status: ${doc.status}.`);
            }

            // Optimistic update status -> published
            const result = tx
                .update(documents)
                .set({
                    status: "published",
                    version: doc.version + 1,
                    updatedAt: timestamp,
                })
                .where(
                    and(
                        eq(documents.id, docId),
                        eq(documents.version, expectedVersion)
                    )
                )
                .returning()
                .all();

            if (result.length === 0) {
                throw new Error(
                    "STALE_UPDATE_ERROR: The document has been updated by another session. Please reload."
                );
            }

            // Audit transition
            tx.insert(auditLogs).values({
                id: randomUUID(),
                documentId: docId,
                actorId: userId,
                action: "publish",
                comment: "Document published to public",
                prevStatus: "approved",
                nextStatus: "published",
                timestamp,
            }).run();

            return { success: true };
        });
    } catch (error: any) {
        throw new Error(error.message);
    }
}

// 8. Archive Document (Admin only, state: draft | submitted | approved | published)
export async function archiveDocument(userId: string, docId: string, expectedVersion: number) {
    try {
        const user = checkAuthSync(userId);

        if (user.role !== "admin") {
            throw new Error("UNAUTHORIZED: Only admins are allowed to archive documents.");
        }

        const timestamp = Date.now();

        return db.transaction((tx) => {
            const doc = tx.select().from(documents).where(eq(documents.id, docId)).get();
            if (!doc) {
                throw new Error("NOT_FOUND: Document not found.");
            }

            if (doc.status === "archived") {
                throw new Error("INVALID_TRANSITION: Document is already archived.");
            }

            // Optimistic update status -> archived
            const result = tx
                .update(documents)
                .set({
                    status: "archived",
                    version: doc.version + 1,
                    updatedAt: timestamp,
                })
                .where(
                    and(
                        eq(documents.id, docId),
                        eq(documents.version, expectedVersion)
                    )
                )
                .returning()
                .all();

            if (result.length === 0) {
                throw new Error(
                    "STALE_UPDATE_ERROR: The document has been updated or archived already."
                );
            }

            // Audit transition
            tx.insert(auditLogs).values({
                id: randomUUID(),
                documentId: docId,
                actorId: userId,
                action: "archive",
                comment: "Document moved to archive (terminal state)",
                prevStatus: doc.status,
                nextStatus: "archived",
                timestamp,
            }).run();

            return { success: true };
        });
    } catch (error: any) {
        throw new Error(error.message);
    }
}
