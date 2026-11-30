import type { Messages } from "./fr";

const en: Messages = {
  common: {
    save: "Save", cancel: "Cancel", delete: "Delete", edit: "Edit", create: "Create",
    add: "Add", close: "Close", confirm: "Confirm", back: "Back", search: "Search",
    loading: "Loading…", yes: "Yes", no: "No", actions: "Actions", none: "None", all: "All",
    saved: "Saved", deleted: "Deleted", error: "Something went wrong", retry: "Retry",
    code: "Code", password: "Password", email: "Email", name: "Name", continue: "Continue",
  },
  nav: {
    dashboard: "Dashboard", inventory: "Inventory", models: "Models", maintenance: "Maintenance",
    calendar: "Calendar", agenda: "Deliveries & pickups", customers: "Customers",
    settingsGroup: "Settings", users: "Users & roles", settings: "Settings", audit: "Audit log",
    openMenu: "Open menu",
  },
  header: {
    myAccount: "My account", logout: "Sign out", language: "Language",
  },
  login: {
    title: "Sign in", subtitle: "Refrigerated trailer fleet management",
    email: "Email", password: "Password", submit: "Sign in",
    totpTitle: "Two-step verification", totpHelp: "Enter the 6-digit code from your authenticator app.",
    totpSubmit: "Verify", totpBack: "Back",
    failed: "Unable to sign in.",
  },
  auth: {
    changePasswordTitle: "Change password",
    changePasswordForced: "You must choose a new password before continuing.",
    currentPassword: "Current password", newPassword: "New password", confirmPassword: "Confirm password",
    passwordMin: "At least {{min}} characters.", passwordMismatch: "Passwords do not match.",
    passwordChanged: "Password changed",
    totpSetupTitle: "Enable two-factor authentication",
    totpSetupForced: "Your role requires two-factor authentication. Set it up to continue.",
    totpScan: "Scan this QR code with your authenticator app, then enter the generated code.",
    totpSecret: "Manual key", totpEnable: "Enable", totpEnabled: "Two-factor authentication enabled",
    totpDisable: "Disable", totpDisabled: "Two-factor authentication disabled",
    totpStart: "Set up", totpDisableHelp: "Confirm with your password to disable.",
    totpRequiredByRole: "Required by your role: it cannot be disabled.",
  },
  account: {
    title: "My account", profile: "Profile", role: "Role", lastLogin: "Last sign-in",
    security: "Security", twoFactor: "Two-factor authentication", twoFactorOn: "Enabled", twoFactorOff: "Disabled",
  },
  errors: {
    denied: "Access denied", deniedHelp: "You do not have permission to view this page.",
    notFound: "Page not found", network: "Unable to reach the server.",
    unauthorized: "Session expired, please sign in again.",
    forbidden: "Action not allowed.", rateLimited: "Too many attempts. Try again later.",
    conflict: "Conflict detected.", home: "Back to home",
  },
  pages: {
    dashboard: "Dashboard", inventory: "Inventory", inventoryNew: "New trailer", inventoryDetail: "Trailer",
    inventoryEdit: "Edit trailer", models: "Models", modelsNew: "New model", modelsDetail: "Model",
    maintenance: "Maintenance", customers: "Customers", customersNew: "New customer", customersDetail: "Customer",
    adminUsers: "Users & roles", adminSettings: "Settings", adminAudit: "Audit log",
    calendar: "Calendar", agenda: "Deliveries & pickups", rentalsNew: "New rental",
    rentalsDetail: "Rental", rentalsEdit: "Edit rental",
  },
};

export default en;
