import { db } from "./index";
import { users } from "./schema";

async function main() {
    console.log("Seeding database...");
    const seededUsers = [
        { id: "1", name: "Alice (Author)", email: "alice@example.com", role: "author" as const },
        { id: "2", name: "Bob (Reviewer)", email: "bob@example.com", role: "reviewer" as const },
        { id: "3", name: "Admin (Admin)", email: "admin@example.com", role: "admin" as const },
        { id: "4", name: "Viewer (Viewer)", email: "viewer@example.com", role: "viewer" as const },
    ];

    for (const user of seededUsers) {
        await db.insert(users).values(user).onConflictDoUpdate({
            target: users.id,
            set: { name: user.name, email: user.email, role: user.role }
        });
    }

    console.log("Database seeded successfully!");
}

main().catch((err) => {
    console.error("Seeding failed: ", err);
    process.exit(1);
});
