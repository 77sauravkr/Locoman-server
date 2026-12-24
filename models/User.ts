import mongoose, { type HydratedDocument, type InferSchemaType } from "mongoose";

const userSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, unique: true },
    // Shown to other people when the username is an email address.
    displayName: { type: String, index: { unique: true, sparse: true } },
    // Absent for accounts created with Google.
    password: String,
    recoveryHash: String,
    googleId: { type: String, index: { unique: true, sparse: true } },
    // Raising this signs the user out everywhere.
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// Finds names that differ only in capitals. Not unique: older accounts may already clash.
userSchema.index({ username: 1, _id: 1 }, { collation: { locale: "en", strength: 2 } });

const User = mongoose.model("User", userSchema);
export type UserDocument = HydratedDocument<InferSchemaType<typeof userSchema>>;

export default User;
