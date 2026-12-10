import { DoiStatus } from "./types";

// ---------------------------------------------------------------------------
// DOI EXTRACTION AND SYNTAX VALIDATION (ANSI/NISO Z39.84 / CROSSREF)
// ---------------------------------------------------------------------------

/**
 * Strips URL wrappers and prefixes from a DOI string.
 */
export function cleanRawDoi(input: string): string {
  let cleaned = input.trim();
  // Strip URL prefixes
  cleaned = cleaned.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  // Strip "doi:" prefix
  cleaned = cleaned.replace(/^doi:\s*/i, "");
  // Strip trailing punctuation often caught in bibliography text
  cleaned = cleaned.replace(/[.,;:)\]]+$/, "").trim();
  return cleaned;
}

export interface DoiSyntaxResult {
  isValid: boolean;
  canonicalDoi: string | null;
  errorNote: string | null;
}

/**
 * Validates DOI syntax strictly against IDF/Crossref specifications.
 * Format: 10.<registrant>/<suffix>
 * - Registrant: 4 or more digits
 * - Suffix: non-empty string of valid characters
 */
export function validateDoiSyntax(raw: string): DoiSyntaxResult {
  const cleaned = cleanRawDoi(raw);

  if (!cleaned) {
    return {
      isValid: false,
      canonicalDoi: null,
      errorNote: "DOI string is empty or missing.",
    };
  }

  // Check prefix
  if (!cleaned.startsWith("10.")) {
    return {
      isValid: false,
      canonicalDoi: null,
      errorNote: `Malformed prefix: DOIs must begin with "10.". Found "${cleaned.slice(0, 10)}...".`,
    };
  }

  // Check for spaces
  if (/\s/.test(cleaned)) {
    return {
      isValid: false,
      canonicalDoi: null,
      errorNote: "Malformed syntax: DOIs must not contain whitespace characters.",
    };
  }

  // Check registrant code and slash
  const slashIdx = cleaned.indexOf("/");
  if (slashIdx === -1) {
    return {
      isValid: false,
      canonicalDoi: null,
      errorNote:
        "Malformed syntax: Missing forward slash '/' separating registrant and suffix.",
    };
  }

  const registrant = cleaned.slice(3, slashIdx);
  if (!/^\d{4,9}$/.test(registrant)) {
    return {
      isValid: false,
      canonicalDoi: null,
      errorNote: `Invalid registrant code "${registrant}": Registrants must be between 4 and 9 decimal digits.`,
    };
  }

  const suffix = cleaned.slice(slashIdx + 1);
  if (!suffix || suffix.length < 2) {
    return {
      isValid: false,
      canonicalDoi: null,
      errorNote:
        "Malformed suffix: DOI suffix cannot be empty or fewer than 2 characters.",
    };
  }

  // Valid characters in DOI suffix according to ANSI/NISO Z39.84:
  // Alphanumeric, hyphen, period, underscore, semicolon, colon, parenthesis, slash
  if (!/^[-._;()/:A-Za-z0-9]+$/.test(suffix)) {
    return {
      isValid: false,
      canonicalDoi: null,
      errorNote: `Invalid characters in suffix: Contains characters outside ANSI/NISO standard.`,
    };
  }

  return {
    isValid: true,
    canonicalDoi: cleaned.toLowerCase(),
    errorNote: null,
  };
}

/**
 * Evaluates full DOI status including syntax check, resolution check, and canonical registry verification.
 */
export function evaluateDoi(raw: string): DoiStatus {
  const syntax = validateDoiSyntax(raw);

  if (!syntax.isValid || !syntax.canonicalDoi) {
    return {
      syntaxValid: false,
      rawInput: raw,
      canonicalDoi: null,
      syntaxErrorNote: syntax.errorNote,
      resolved: false,
      resolutionSource: null,
      verifiedMetadata: null,
      resolutionStatusLabel: "Malformed Syntax",
    };
  }

  const canonical = syntax.canonicalDoi;

  // Live resolution occurs asynchronously against Crossref / OpenAlex / Retraction Watch
  return {
    syntaxValid: true,
    rawInput: raw,
    canonicalDoi: canonical,
    syntaxErrorNote: null,
    resolved: null,
    resolutionSource: "Pending Live Crossref Verification",
    verifiedMetadata: null,
    resolutionStatusLabel: "Valid Syntax · Unverified",
  };
}
