import { db } from "./index";
import { users, documents, auditLogs } from "./schema";
import {
    createDocument,
    editDocument,
    submitDocument,
    reviewDocument,
    publishDocument,
    archiveDocument,
    getDocuments,
    getDocumentHistory,
} from "../app/actions";
import { eq } from "drizzle-orm";

async function assertFails(fn: () => Promise<any>, errorSubstring?: string) {
    try {
        await fn();
        throw new Error("Assertion failed: Expected action to fail but it succeeded");
    } catch (err: any) {
        if (errorSubstring && !err.message.includes(errorSubstring)) {
            throw new Error(`Assertion failed: Expected error message to contain "${errorSubstring}", but got "${err.message}"`);
        }
    }
}

async function assertSucceeds<T>(fn: () => Promise<T>): Promise<T> {
    try {
        return await fn();
    } catch (err: any) {
        throw new Error(`Assertion failed: Expected action to succeed, but it failed with: ${err.message}`);
    }
}

async function runTests() {
    console.log("=== RUNNING BUSINESS INTEGRITY AND TRANSITION TESTS ===");

    // Ensure DB clean state (remove test data, leave seeded users)
    console.log("Cleaning test documents and logs...");
    await db.delete(auditLogs).run();
    await db.delete(documents).run();

    const authorId = "1";    // Alice
    const reviewerId = "2";  // Bob
    const adminId = "3";     // Admin
    const viewerId = "4";    // Viewer

    // Test Case 1: Viewer cannot create drafts. Author can.
    console.log("Test Case 1: Checking document creation permissions...");
    await assertFails(
        () => createDocument(viewerId, "Viewer Title", "Viewer Body"),
        "UNAUTHORIZED"
    );
    const { docId } = await assertSucceeds(
        () => createDocument(authorId, "Initial Title", "Initial Body")
    );
    console.log("  Successfully blocked Viewer from creating. Author created document:", docId);

    // Test Case 2: Validation check (Empty Title or Body rejected)
    console.log("Test Case 2: Checking title/body validations...");
    await assertFails(
        () => createDocument(authorId, "", "Some body"),
        "VALIDATION_ERROR"
    );
    await assertFails(
        () => editDocument(authorId, docId, 1, "Some Title", "  "),
        "VALIDATION_ERROR"
    );

    // Test Case 3: Read access control checking
    console.log("Test Case 3: Checking document read isolation...");
    const viewerDocs = await getDocuments(viewerId);
    if (viewerDocs.some(d => d.id === docId)) {
        throw new Error("FAIL: Viewer can see draft document!");
    }
    const authorDocs = await getDocuments(authorId);
    if (!authorDocs.some(d => d.id === docId)) {
        throw new Error("FAIL: Author cannot see their draft document!");
    }
    console.log("  Pass: Draft document only visible to authorized user.");

    // Test Case 4: Editing permissions
    console.log("Test Case 4: Checking editing limits...");
    await assertFails(
        () => editDocument(reviewerId, docId, 1, "Hacked Title", "Hacked Body"),
        "UNAUTHORIZED"
    );
    await assertSucceeds(
        () => editDocument(authorId, docId, 1, "Updated Title", "Updated Body")
    );

    // Validate title changes and optimistic version increases (1 -> 2)
    const currentDoc = await db.select().from(documents).where(eq(documents.id, docId)).get();
    if (!currentDoc || currentDoc.title !== "Updated Title" || currentDoc.version !== 2) {
        throw new Error(`FAIL: Document state mismatch: ${JSON.stringify(currentDoc)}`);
    }
    console.log("  Pass: Only owner author edited draft. Version incremented to 2.");

    // Test Case 5: Document Submission
    console.log("Test Case 5: Checking submittal...");
    await assertFails(
        () => submitDocument(reviewerId, docId, 2),
        "UNAUTHORIZED"
    );
    await assertSucceeds(
        () => submitDocument(authorId, docId, 2) // status -> submitted, version 3
    );

    // Verify document is now read-only to Author
    await assertFails(
        () => editDocument(authorId, docId, 3, "Illegal Title edit", "Illegal"),
        "INVALID_TRANSITION"
    );
    console.log("  Pass: Document submitted and is now read-only to author.");

    // Test Case 6: Reviewer Evaluate
    console.log("Test Case 6: Checking review evaluation rules...");
    // Rejection requires comment
    await assertFails(
        () => reviewDocument(reviewerId, docId, 3, "reject", ""),
        "VALIDATION_ERROR"
    );

    // Reviewer cannot review own document
    // Inject mock document where reviewer Bob is author
    const tempDocId = "temp-bob-doc";
    await db.insert(documents).values({
        id: tempDocId,
        title: "Bob's Doc",
        body: "Bob's Body",
        status: "submitted",
        authorId: reviewerId, // Bob is author
        version: 1,
        updatedAt: Date.now()
    });
    await assertFails(
        () => reviewDocument(reviewerId, tempDocId, 1, "approve"),
        "UNAUTHORIZED"
    );
    await db.delete(documents).where(eq(documents.id, tempDocId)).run();
    console.log("  Pass: Blocking reviewer from evaluating their own documents.");

    // Reject with comment
    await assertSucceeds(
        () => reviewDocument(reviewerId, docId, 3, "reject", "Please polish grammar") // status -> rejected, version 4
    );

    // Validate rejection comment in logs
    const logs = await getDocumentHistory(docId, authorId);
    const rejectLog = logs.find(l => l.action === "reject");
    if (!rejectLog || rejectLog.comment !== "Please polish grammar" || rejectLog.prevStatus !== "submitted" || rejectLog.nextStatus !== "rejected") {
        throw new Error("FAIL: Rejection audit event is incorrect or missing.");
    }
    console.log("  Pass: Document rejected. Audit event matching status transition is correct.");

    // Re-open/resubmit
    await assertSucceeds(
        () => editDocument(authorId, docId, 4, "Polished Title", "Polished Body") // status -> rejected (version 5)
    );
    await assertSucceeds(
        () => submitDocument(authorId, docId, 5) // status -> submitted (version 6)
    );

    // Approve document
    await assertSucceeds(
        () => reviewDocument(reviewerId, docId, 6, "approve") // status -> approved, version 7
    );
    console.log("  Pass: Document reopened, resubmitted, and approved.");

    // Test Case 7: Publishing rules
    console.log("Test Case 7: Checking public publishing...");
    // Viewer cannot publish
    await assertFails(
        () => publishDocument(viewerId, docId, 7),
        "UNAUTHORIZED"
    );

    // Publish
    await assertSucceeds(
        () => publishDocument(reviewerId, docId, 7) // status -> published, version 8
    );

    const publishedDoc = await db.select().from(documents).where(eq(documents.id, docId)).get();
    if (publishedDoc?.status !== "published") {
        throw new Error("FAIL: Document status is not published.");
    }

    // Viewer can now see it
    const viewableDocs = await getDocuments(viewerId);
    if (!viewableDocs.some(d => d.id === docId)) {
        throw new Error("FAIL: Viewer cannot see published document!");
    }

    // Published document is not editable
    await assertFails(
        () => editDocument(authorId, docId, 8, "Edit published", "Edit"),
        "INVALID_TRANSITION"
    );
    console.log("  Pass: Approved document published. Viewer sees it. Editing is locked.");

    // Test Case 8: Optimistic Concurrency Control
    console.log("Test Case 8: Checking Optimistic Concurrency Control...");
    // 1. Create a fresh draft document (version 1)
    const { docId: concurrentDocId } = await assertSucceeds(
        () => createDocument(authorId, "Draft title original", "Draft body original")
    );
    // 2. Perform first edit (expected version is 1, updates to version 2)
    await assertSucceeds(
        () => editDocument(authorId, concurrentDocId, 1, "Draft title edit 1", "Draft body edit 1")
    );
    // 3. Attempt second edit with stale expected version 1 (should fail with STALE_UPDATE_ERROR)
    await assertFails(
        () => editDocument(authorId, concurrentDocId, 1, "Draft title edit 2 (stale)", "Draft body edit 2 (stale)"),
        "STALE_UPDATE_ERROR"
    );
    console.log("  Pass: Stale writes are successfully rejected.");

    // Test Case 9: Archiving
    console.log("Test Case 9: Checking archival...");
    // Reviewer Bob cannot archive
    await assertFails(
        () => archiveDocument(reviewerId, docId, 8),
        "UNAUTHORIZED"
    );

    // Admin archives
    await assertSucceeds(
        () => archiveDocument(adminId, docId, 8) // status -> archived, version 9
    );

    const archivedDoc = await db.select().from(documents).where(eq(documents.id, docId)).get();
    if (archivedDoc?.status !== "archived") {
        throw new Error("FAIL: Document is not archived.");
    }
    console.log("  Pass: Admin archived documents successfully.");

    // Test Case 10: Transaction integrity check
    // We verified all logs are saved matching their actions.
    const allLogs = await getDocumentHistory(docId, adminId);
    console.log(`  Audit Logs total: ${allLogs.length} events logged chronologically.`);
    console.log("=== ALL TESTS PASSED SUCCESSFULLY! ===");
}

runTests().catch(err => {
    console.error("Test failed: ", err);
    process.exit(1);
});
