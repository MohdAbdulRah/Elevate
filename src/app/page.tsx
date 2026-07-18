"use client";

import { useEffect, useState } from "react";
import {
  getDocuments,
  getDocumentHistory,
  createDocument,
  editDocument,
  submitDocument,
  reviewDocument,
  publishDocument,
  archiveDocument,
} from "./actions";
import {
  FileText,
  User as UserIcon,
  Check,
  X,
  Send,
  Archive,
  BookOpen,
  Plus,
  RefreshCw,
  Clock,
  Eye,
  AlertTriangle,
  Sparkles,
} from "lucide-react";

// Predefined seeded logins
const SEEDED_USERS = [
  { id: "1", name: "Alice", email: "alice@example.com", role: "author" },
  { id: "2", name: "Bob", email: "bob@example.com", role: "reviewer" },
  { id: "3", name: "Admin", email: "admin@example.com", role: "admin" },
  { id: "4", name: "Viewer", email: "viewer@example.com", role: "viewer" },
];

export default function Dashboard() {
  const [activeUserId, setActiveUserId] = useState("1"); // Alice by default
  const [documents, setDocuments] = useState<any[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedDocHistory, setSelectedDocHistory] = useState<any[]>([]);

  // Creation / Editing states
  const [isCreating, setIsCreating] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formBody, setFormBody] = useState("");

  // Evaluation reject modal
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectComment, setRejectComment] = useState("");

  // Feedback states
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const activeUser = SEEDED_USERS.find((u) => u.id === activeUserId)!;

  // Load documents list
  const loadDocumentsList = async (user_id: string, selectFirstOnNewList = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const docs = await getDocuments(user_id);
      setDocuments(docs);
      if (selectFirstOnNewList && docs.length > 0) {
        setSelectedDocId(docs[0].id);
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to retrieve documents");
    } finally {
      setLoading(false);
    }
  };

  // Load a single document's audit history
  const loadDocHistory = async (docId: string, user_id: string) => {
    try {
      const history = await getDocumentHistory(docId, user_id);
      setSelectedDocHistory(history);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to load document history");
    }
  };

  // Initial load
  useEffect(() => {
    loadDocumentsList(activeUserId, true);
    setSuccessMsg(null);
    setErrorMsg(null);
    setIsCreating(false);
    setIsEditing(false);
  }, [activeUserId]);

  // Load history whenever selected document changes
  useEffect(() => {
    if (selectedDocId) {
      loadDocHistory(selectedDocId, activeUserId);
      setIsEditing(false);
      setIsCreating(false);
    } else {
      setSelectedDocHistory([]);
    }
  }, [selectedDocId]);

  const selectedDoc = documents.find((d) => d.id === selectedDocId);

  // Auto clear success message after 5 seconds
  useEffect(() => {
    if (successMsg) {
      const timer = setTimeout(() => setSuccessMsg(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [successMsg]);

  // Actions
  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!formTitle.trim() || !formBody.trim()) {
      setErrorMsg("Title and body are required to create a draft.");
      return;
    }

    setLoading(true);
    try {
      const result = await createDocument(activeUserId, formTitle, formBody);
      setSuccessMsg("Draft document created successfully!");
      setFormTitle("");
      setFormBody("");
      setIsCreating(false);

      // Reload and auto select new item
      await loadDocumentsList(activeUserId);
      setSelectedDocId(result.docId);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleEditDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!formTitle.trim() || !formBody.trim()) {
      setErrorMsg("Title and body are required.");
      return;
    }

    setLoading(true);
    try {
      await editDocument(
        activeUserId,
        selectedDoc.id,
        selectedDoc.version,
        formTitle,
        formBody
      );
      setSuccessMsg("Document content updated successfully!");
      setIsEditing(false);

      // Refresh documents which updates selectedDoc details
      await loadDocumentsList(activeUserId);
      await loadDocHistory(selectedDoc.id, activeUserId);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleStartEdit = () => {
    if (!selectedDoc) return;
    setFormTitle(selectedDoc.title);
    setFormBody(selectedDoc.body);
    setIsEditing(true);
    setIsCreating(false);
  };

  const handleSubmitReview = async () => {
    if (!selectedDoc) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      await submitDocument(activeUserId, selectedDoc.id, selectedDoc.version);
      setSuccessMsg("Document submitted to review queue!");
      await loadDocumentsList(activeUserId);
      await loadDocHistory(selectedDoc.id, activeUserId);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleReviewDecision = async (action: "approve" | "reject") => {
    if (!selectedDoc) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (action === "reject") {
      setShowRejectModal(true);
      setRejectComment("");
      return;
    }

    setLoading(true);
    try {
      await reviewDocument(activeUserId, selectedDoc.id, selectedDoc.version, "approve");
      setSuccessMsg("Document approved successfully!");
      await loadDocumentsList(activeUserId);
      await loadDocHistory(selectedDoc.id, activeUserId);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const submitRejectWithComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc) return;
    if (!rejectComment.trim()) {
      setErrorMsg("A comment is required on rejection.");
      setShowRejectModal(false);
      return;
    }

    setLoading(true);
    setShowRejectModal(false);
    try {
      await reviewDocument(
        activeUserId,
        selectedDoc.id,
        selectedDoc.version,
        "reject",
        rejectComment
      );
      setSuccessMsg("Document rejected with review comments.");
      await loadDocumentsList(activeUserId);
      await loadDocHistory(selectedDoc.id, activeUserId);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handlePublish = async () => {
    if (!selectedDoc) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      await publishDocument(activeUserId, selectedDoc.id, selectedDoc.version);
      setSuccessMsg("Document published! It is now visible to viewers.");
      await loadDocumentsList(activeUserId);
      await loadDocHistory(selectedDoc.id, activeUserId);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleArchive = async () => {
    if (!selectedDoc) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      await archiveDocument(activeUserId, selectedDoc.id, selectedDoc.version);
      setSuccessMsg("Document archived (moved out of workflow).");
      await loadDocumentsList(activeUserId);
      await loadDocHistory(selectedDoc.id, activeUserId);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const isStaleConflict = errorMsg?.includes("STALE_UPDATE_ERROR");

  return (
    <div className="app-container">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="brand-section">
          <div className="brand-logo">E</div>
          <span className="brand-name">ElevateBox Approval</span>
        </div>

        {/* User Switcher */}
        <div className="auth-card glass-panel">
          <label className="dropdown-label">Simulate Session Auth</label>
          <select
            className="user-select"
            value={activeUserId}
            onChange={(e) => setActiveUserId(e.target.value)}
          >
            {SEEDED_USERS.map((usr) => (
              <option key={usr.id} value={usr.id}>
                {usr.name} ({usr.role})
              </option>
            ))}
          </select>
          <div className="user-info">
            <span className="dropdown-label">Current Role</span>
            <span className="role-badge">{activeUser.role}</span>
          </div>
        </div>

        {/* Navigation Sidebar List */}
        <nav className="sidebar-nav">
          <button className="nav-item active">
            <BookOpen size={16} /> All Documents
          </button>
        </nav>

        <div style={{ fontSize: "11px", color: "var(--text-muted)", textAlign: "center" }}>
          SWE Challenge &middot; July 19 2026
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="main-content">
        {/* Header bar */}
        <div className="page-header">
          <div>
            <h1 className="page-title">Document Approval Dashboard</h1>
            <p style={{ color: "var(--text-secondary)", fontSize: "13px", marginTop: "4px" }}>
              Enforce strict state workflow machines, role permissions & audit tracking.
            </p>
          </div>
          <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
            <button
              className="btn btn-secondary"
              onClick={() => loadDocumentsList(activeUserId)}
              title="Refresh list"
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? "spin-animation" : ""} />
              Refresh
            </button>
            {activeUser.role === "author" && (
              <button
                className="btn btn-primary"
                onClick={() => {
                  setIsCreating(true);
                  setIsEditing(false);
                  setSelectedDocId(null);
                  setFormTitle("");
                  setFormBody("");
                  setErrorMsg(null);
                }}
              >
                <Plus size={16} />
                Create Draft
              </button>
            )}
          </div>
        </div>

        {/* Floating alerts */}
        {errorMsg && (
          <div className={`alert ${isStaleConflict ? "alert-warning" : "alert-danger"}`} role="alert">
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <div>
              <strong>{isStaleConflict ? "Concurrency Collision!" : "Operation Refused"}</strong>
              <p style={{ marginTop: "4px", fontSize: "12.5px" }}>{errorMsg}</p>
              {isStaleConflict && (
                <button
                  className="btn btn-secondary"
                  style={{ padding: "4px 8.5px", fontSize: "11px", marginTop: "8px" }}
                  onClick={() => loadDocumentsList(activeUserId)}
                >
                  Sync Document State
                </button>
              )}
            </div>
          </div>
        )}

        {successMsg && (
          <div className="alert alert-success" role="alert">
            <Check size={18} style={{ flexShrink: 0 }} />
            <div>{successMsg}</div>
          </div>
        )}

        {/* Dashboard Grid */}
        <div className="dashboard-grid">

          {/* Documents Lists Card */}
          <div className="glass-panel" style={{ height: "max-content" }}>
            <div className="panel-header">
              <span className="panel-title">Active Work Items ({documents.length})</span>
            </div>

            {documents.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📁</div>
                <div className="empty-text">No documents in view range for your role.</div>
              </div>
            ) : (
              <div className="document-list">
                {documents.map((doc) => {
                  const isSelected = doc.id === selectedDocId;
                  return (
                    <div
                      key={doc.id}
                      className={`doc-card ${isSelected ? "active" : ""}`}
                      onClick={() => {
                        setSelectedDocId(doc.id);
                        setErrorMsg(null);
                        setSuccessMsg(null);
                      }}
                      style={
                        isSelected
                          ? { borderLeft: "4px solid var(--primary)", paddingLeft: "16px" }
                          : {}
                      }
                    >
                      <div className="doc-card-header">
                        <span className="doc-card-title">{doc.title}</span>
                        <span className={`doc-badge ${doc.status}`}>{doc.status}</span>
                      </div>

                      <div className="doc-card-body-preview">{doc.body}</div>

                      <div className="doc-card-meta">
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                          <UserIcon size={12} /> {doc.authorName}
                        </span>
                        <span>Ver: {doc.version}</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                          <Clock size={12} /> {new Date(doc.updatedAt).toLocaleTimeString()}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Details & Actions Panel */}
          <div className="detail-view">

            {/* Create Draft Panel Form */}
            {isCreating && activeUser.role === "author" && (
              <div className="glass-panel">
                <div className="panel-header">
                  <span className="panel-title">Write New Draft Document</span>
                </div>
                <form onSubmit={handleCreateDraft} className="detail-body">
                  <div className="form-group">
                    <label className="form-label">Document Title</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Enter a title..."
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Body Content</label>
                    <textarea
                      className="form-textarea"
                      placeholder="Write your document content here..."
                      value={formBody}
                      onChange={(e) => setFormBody(e.target.value)}
                      required
                    ></textarea>
                  </div>
                  <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setIsCreating(false)}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={loading}>
                      Save Draft
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Edit Draft Form */}
            {isEditing && selectedDoc && activeUser.role === "author" && (
              <div className="glass-panel">
                <div className="panel-header">
                  <span className="panel-title">Edit Draft: {selectedDoc.title}</span>
                </div>
                <form onSubmit={handleEditDraft} className="detail-body">
                  <div className="form-group">
                    <label className="form-label">Document Title</label>
                    <input
                      type="text"
                      className="form-input"
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Body Content</label>
                    <textarea
                      className="form-textarea"
                      value={formBody}
                      onChange={(e) => setFormBody(e.target.value)}
                      required
                    ></textarea>
                  </div>
                  <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setIsEditing(false)}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={loading}>
                      Save Changes
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Standard Detail / Timeline Panel */}
            {!isCreating && !isEditing && (
              <div className="glass-panel">
                {!selectedDoc ? (
                  <div className="empty-state" style={{ padding: "64px 32px" }}>
                    <div className="empty-icon">👈</div>
                    <div className="empty-text" style={{ fontSize: "15px" }}>
                      Select a document from the left list to review its state, edit content, publish, or view its complete audit history.
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="panel-header">
                      <span className="panel-title">Inspect Document Details</span>
                      <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                        UUID: {selectedDoc.id.substring(0, 8)}...
                      </span>
                    </div>

                    <div className="detail-body">
                      {/* Meta Columns */}
                      <div className="detail-meta-row">
                        <div className="meta-item">
                          <span className="meta-label">Author Owner</span>
                          <span className="meta-value">{selectedDoc.authorName}</span>
                        </div>
                        <div className="meta-item">
                          <span className="meta-label">Machine Status</span>
                          <span className={`doc-badge ${selectedDoc.status}`} style={{ margin: "2px 0" }}>
                            {selectedDoc.status}
                          </span>
                        </div>
                        <div className="meta-item">
                          <span className="meta-label">Data Version</span>
                          <span className="meta-value">v{selectedDoc.version}</span>
                        </div>
                        <div className="meta-item">
                          <span className="meta-label">Last Modified</span>
                          <span className="meta-value">
                            {new Date(selectedDoc.updatedAt).toLocaleTimeString()}
                          </span>
                        </div>
                      </div>

                      {/* Content Area */}
                      <div className="detail-content">
                        <h2 className="detail-title">{selectedDoc.title}</h2>
                        <p className="detail-text">{selectedDoc.body}</p>
                      </div>

                      {/* Enforced State transitions / Action block */}
                      <div className="action-box">
                        <span className="action-box-title">Workflow Actions Enforced</span>
                        <div className="action-buttons">

                          {/* Case 1: Author Owner edits or submits Draft/Rejected */}
                          {activeUser.role === "author" &&
                            selectedDoc.authorId === activeUserId &&
                            (selectedDoc.status === "draft" || selectedDoc.status === "rejected") && (
                              <>
                                <button className="btn btn-secondary" onClick={handleStartEdit}>
                                  Edit Content
                                </button>
                                <button className="btn btn-primary" onClick={handleSubmitReview}>
                                  <Send size={14} /> Submit Review
                                </button>
                              </>
                            )}

                          {/* Case 2: Reviewer Evaluates Submitted (not their own) */}
                          {activeUser.role === "reviewer" &&
                            selectedDoc.status === "submitted" &&
                            selectedDoc.authorId !== activeUserId && (
                              <>
                                <button
                                  className="btn btn-primary"
                                  onClick={() => handleReviewDecision("approve")}
                                  style={{ backgroundColor: "var(--status-approved)", color: "white" }}
                                >
                                  <Check size={14} /> Approve
                                </button>
                                <button
                                  className="btn btn-danger"
                                  onClick={() => handleReviewDecision("reject")}
                                >
                                  <X size={14} /> Reject
                                </button>
                              </>
                            )}

                          {/* Refusing reviewer to evaluate their own */}
                          {activeUser.role === "reviewer" &&
                            selectedDoc.status === "submitted" &&
                            selectedDoc.authorId === activeUserId && (
                              <div style={{ color: "var(--status-rejected)", fontSize: "11px", fontWeight: "600" }}>
                                Blocked: You authored this document. Reviewer checks require different users.
                              </div>
                            )}

                          {/* Case 3: Reviewer or Admin publishes Approved */}
                          {(activeUser.role === "reviewer" || activeUser.role === "admin") &&
                            selectedDoc.status === "approved" && (
                              <button className="btn btn-primary" onClick={handlePublish}>
                                <Sparkles size={14} /> Publish Publicly
                              </button>
                            )}

                          {/* Case 4: Admin archives active documents */}
                          {activeUser.role === "admin" && selectedDoc.status !== "archived" && (
                            <button className="btn btn-danger" onClick={handleArchive}>
                              <Archive size={14} /> Archive Document
                            </button>
                          )}

                          {/* Visual check for viewers */}
                          {activeUser.role === "viewer" && (
                            <div style={{ color: "var(--status-published)", fontSize: "11.5px", display: "inline-flex", alignItems: "center", gap: "6px" }}>
                              <Eye size={13} /> Viewer read-only state.
                            </div>
                          )}

                          {/* Empty actions */}
                          {selectedDoc.status === "published" && activeUser.role !== "admin" && (
                            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                              Document published. Content locked.
                            </span>
                          )}
                          {selectedDoc.status === "archived" && (
                            <span style={{ fontSize: "12.5px", color: "var(--status-archived)", fontWeight: "600" }}>
                              Document archived in terminal state.
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Audit History Logs timeline */}
                      <div style={{ marginTop: "24px" }}>
                        <span className="dropdown-label" style={{ display: "block", marginBottom: "16px" }}>
                          <Clock size={12} style={{ verticalAlign: "middle", marginRight: "6px" }} />
                          Chronological Audit Trail
                        </span>

                        {selectedDocHistory.length === 0 ? (
                          <div className="empty-state" style={{ padding: "16px" }}>
                            <div className="empty-text">No audit history found.</div>
                          </div>
                        ) : (
                          <div className="timeline">
                            {selectedDocHistory.map((log) => (
                              <div key={log.id} className="timeline-item">
                                <div
                                  className={`timeline-dot ${log.nextStatus === selectedDoc.status ? "active" : ""
                                    }`}
                                />
                                <div className="timeline-content">
                                  <span className="timeline-header">
                                    <span className="timeline-actor">
                                      {log.actorName} ({log.actorRole})
                                    </span>
                                    changed document: {log.action}
                                  </span>

                                  {log.comment && (
                                    <div className="timeline-comment">{log.comment}</div>
                                  )}

                                  <div className="timeline-time">
                                    {new Date(log.timestamp).toLocaleString()}
                                  </div>

                                  {log.prevStatus !== log.nextStatus && (
                                    <div className="timeline-transition">
                                      <span>{log.prevStatus || "None"}</span>
                                      <span className="timeline-arrow">&rarr;</span>
                                      <span style={{ color: "var(--text-primary)" }}>
                                        {log.nextStatus}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Reject comment modal dialog overlay */}
      {showRejectModal && selectedDoc && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel" style={{ background: "var(--bg-surface)" }}>
            <div className="modal-header">
              <span className="panel-title">Provide Rejection Audit Comments</span>
            </div>

            <form onSubmit={submitRejectWithComment}>
              <div className="detail-body">
                <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "16px" }}>
                  A revision comment is strictly required to rejection evaluate the document (ID: {selectedDoc.id.substring(0, 8)}). The author will see this log and reopen edit.
                </p>
                <div className="form-group">
                  <label className="form-label">Reviewer Comments</label>
                  <textarea
                    className="form-textarea"
                    placeholder="E.g., Please polish section 2, or check concurrency numbers..."
                    value={rejectComment}
                    onChange={(e) => setRejectComment(e.target.value)}
                    required
                    autoFocus
                  ></textarea>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowRejectModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-danger">
                  Confirm Reject
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
