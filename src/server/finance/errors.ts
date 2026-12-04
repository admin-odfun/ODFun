import { NextResponse } from "next/server";
import { HierarchyForbiddenError, HierarchyNotFoundError } from "@/server/rbac/hierarchy";
import { jsonError } from "@/server/rbac/guards";

export class FinanceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly messageHiEn: string;

  constructor(statusCode: number, code: string, message: string, messageHiEn: string) {
    super(message);
    this.name = "FinanceError";
    this.statusCode = statusCode;
    this.code = code;
    this.messageHiEn = messageHiEn;
  }
}

export class FinanceValidationError extends FinanceError {
  constructor(message: string, messageHiEn: string, code = "VALIDATION_ERROR") {
    super(400, code, message, messageHiEn);
    this.name = "FinanceValidationError";
  }
}

export class FinanceForbiddenError extends FinanceError {
  constructor(message: string, messageHiEn: string, code = "FORBIDDEN") {
    super(403, code, message, messageHiEn);
    this.name = "FinanceForbiddenError";
  }
}

export class FinanceNotFoundError extends FinanceError {
  constructor(message: string, messageHiEn: string, code = "NOT_FOUND") {
    super(404, code, message, messageHiEn);
    this.name = "FinanceNotFoundError";
  }
}

export class FinanceConflictError extends FinanceError {
  constructor(message: string, messageHiEn: string, code = "CONFLICT") {
    super(409, code, message, messageHiEn);
    this.name = "FinanceConflictError";
  }
}

export class InsufficientBalanceError extends FinanceError {
  constructor(message: string, messageHiEn: string) {
    super(422, "INSUFFICIENT_BALANCE", message, messageHiEn);
    this.name = "InsufficientBalanceError";
  }
}

export class AccountStatusError extends FinanceError {
  constructor(message: string, messageHiEn: string) {
    super(422, "ACCOUNT_INACTIVE", message, messageHiEn);
    this.name = "AccountStatusError";
  }
}

export class LedgerImbalanceError extends FinanceError {
  constructor(message: string) {
    super(
      500,
      "LEDGER_IMBALANCE",
      message,
      "लेजर एंट्री में डेबिट और क्रेडिट का संतुलन नहीं मिला।"
    );
    this.name = "LedgerImbalanceError";
  }
}

export function toFinanceHttpError(error: unknown, requestId: string): NextResponse {
  if (error instanceof FinanceError) {
    return jsonError(
      error.statusCode,
      error.code,
      error.message,
      error.messageHiEn,
      requestId
    );
  }
  if (error instanceof HierarchyForbiddenError) {
    return jsonError(
      403,
      "BRANCH_FORBIDDEN",
      error.message,
      "अन्य branch या अनधिकृत यूज़र डेटा देखना मना है।",
      requestId
    );
  }
  if (error instanceof HierarchyNotFoundError) {
    return jsonError(
      404,
      "USER_NOT_FOUND",
      error.message,
      "यूज़र नहीं मिला।",
      requestId
    );
  }

  console.error("[finance-api-error]", { requestId, error });
  return jsonError(
    500,
    "INTERNAL_ERROR",
    "An unexpected financial processing error occurred.",
    "फाइनेंशियल प्रोसेसिंग में एक अप्रत्याशित त्रुटि हुई।",
    requestId
  );
}
