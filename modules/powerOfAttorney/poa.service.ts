import type { Request } from "express";
import type { Model } from "mongoose";
import { type IPowerOfAttorney } from "@/models/powerOfAttorney.model.js";
import { type IClient } from "@/models/client.model.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import type { CreatePoaInput, UpdatePoaInput } from "./poa.schemas.js";
import { getActiveProvider, getProvider } from "@/storage/index.js";
import type { StorageProvider } from "@/enums/storage-provider.enum.js";

// ── Type ────────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * PoaApiResponse — the shape returned by every service method.
 *
 * storageKey and storageProvider are STRIPPED from API responses.
 * documentSignedUrl replaces them — it is a time-limited URL generated fresh
 * per request from the document's actual storageKey + storageProvider.
 * It must never be stored in the database.
 */
export type PoaApiResponse = Omit<
  IPowerOfAttorney,
  "storageKey" | "storageProvider"
> & { documentSignedUrl: string | null };

// ── Population helpers ────────────────────────────────────────────────────────

const LIST_POPULATE = [
  { path: "client", select: "fullNameAr fullNameEn" },
  { path: "governorate", select: "nameAr nameEn" },
  { path: "createdBy", select: "firstName lastName" },
] as const;

// ── Internal helpers ──────────────────────────────────────────────────────────

/**
 * Intercept Mongoose duplicate key errors (code 11000) on the
 * (tenant, poaNumber, poaYear) unique index and rethrow as a
 * meaningful AppError with ErrorCode.POA_DUPLICATE.
 *
 * The centralized errorHandler already produces a 409 for 11000 errors,
 * but it cannot attach a specific errorCode string. This explicit catch
 * gives clients a machine-readable code to act on.
 */
const rethrowDuplicate = (err: unknown): never => {
  if ((err as any)?.code === 11000) {
    throw new AppError(
      "A POA with this number and year already exists for this tenant.",
      HTTPSTATUS.CONFLICT,
      ErrorCode.POA_DUPLICATE,
    );
  }
  throw err;
};

// ── Service ───────────────────────────────────────────────────────────────────

export class PoaService {
  constructor(
    private readonly PowerOfAttorneyModel: Model<IPowerOfAttorney>,
    private readonly ClientModel: Model<IClient>,
  ) {}

  // ── Private: response transformation ─────────────────────────────────────

  /**
   * Strips storageKey + storageProvider from the DB document and generates
   * a fresh signed URL. Called before every return statement.
   *
   * Why we strip these fields:
   *   - storageKey reveals internal object key structure (security)
   *   - storageProvider is an implementation detail
   *   - Clients should only ever receive the time-limited signed URL
   *
   * Why signed URL is generated here (not in controller):
   *   - The service owns the storage abstraction
   *   - Controllers must remain zero-logic
   *   - Consistent: all paths (create, get, update, list) go through this helper
   */
  private async toApiResponse(poa: IPowerOfAttorney): Promise<PoaApiResponse> {
    let documentSignedUrl: string | null = null;

    if (poa.storageKey && poa.storageProvider && poa.storageExt) {
      // Route to the provider that ACTUALLY HOLDS this document.
      // During migration, poa.storageProvider may differ from STORAGE_PROVIDER env var.
      documentSignedUrl = await getProvider(
        poa.storageProvider as StorageProvider,
      ).getSignedUrl(poa.storageKey, poa.storageExt);
    }

    // Build response — explicitly omit storage internals
    const poaObj = poa as any;
    const { storageKey: _sk, storageProvider: _sp, ...rest } = poaObj;

    return { ...rest, documentSignedUrl };
  }

  private async toApiResponseArray(
    poas: IPowerOfAttorney[],
  ): Promise<PoaApiResponse[]> {
    // Signed URL generation is local crypto (no network) — safe for array processing
    return Promise.all(poas.map((p) => this.toApiResponse(p)));
  }

  // ── createPoa ──────────────────────────────────────────────────────────────

  async createPoa(
    req: Request,
    dto: CreatePoaInput,
    file?: Express.Multer.File,
  ): Promise<{ poa: PoaApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // Validate client exists in the same tenant and is not soft-deleted
    const client = await this.ClientModel.findOne({
      _id: dto.client,
      ...tenantFilter,
      isDeleted: false,
    });
    if (!client) {
      throw new AppError(
        "Client not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CLIENT_NOT_FOUND,
      );
    }

    // Attempt Cloudinary upload if a file was provided (file is optional — §6 constraint)
    let storageKey: string | null = null;
    let storageExt: string | null = null;
    let storageProvider: StorageProvider | null = null;

    if (file) {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      // Normalised storage key - `${tenantId}-${poaNumber}-${poaYear}` — stable and unique per tenant
      const key = `poa-documents/${tenantFilter.tenant}-${dto.poaNumber}-${dto.poaYear}.${safeName.split(".").pop()}`;
      const result = await getActiveProvider().upload(
        file.buffer,
        key,
        file.mimetype,
      );
      storageKey = result.storageKey;
      storageExt = result.storageExt;
      storageProvider = result.provider;
    }

    let poa: IPowerOfAttorney;
    const cleanDto = Object.fromEntries(
      Object.entries(dto).filter(([_, v]) => v !== undefined && v),
    );
    try {
      poa = await this.PowerOfAttorneyModel.create({
        ...cleanDto,
        tenant: tenantFilter.tenant,
        storageKey,
        storageExt,
        storageProvider,
        createdBy: req.user!._id,
      });
    } catch (err) {
      // If upload succeeded but DB create failed, clean up the orphaned file
      if (storageKey && storageProvider && storageExt) {
        await getProvider(storageProvider)
          .delete(storageKey, storageExt)
          .catch((e) =>
            console.warn(
              "[PoaService.createPoa] Orphaned file cleanup failed:",
              e,
            ),
          );
      }
      rethrowDuplicate(err);
    }

    const populated = await this.PowerOfAttorneyModel.findById(poa!._id)
      .populate(LIST_POPULATE as any)
      .lean();

    return { poa: await this.toApiResponse(populated!) };
  }

  // ── listPoas ───────────────────────────────────────────────────────────────

  async listPoas(
    req: Request,
    query: {
      page?: number;
      limit?: number;
      clientId?: string;
      poaType?: string;
      isActive?: boolean;
      poaYear?: number;
    },
  ): Promise<{ items: PoaApiResponse[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      ...tenantFilter,
      isDeleted: false,
    };

    if (query.poaType) filter["poaType"] = query.poaType;
    if (query.isActive !== undefined) filter["isActive"] = query.isActive;
    if (query.poaYear) filter["poaYear"] = query.poaYear;

    // Verify the clientId belongs to this tenant before filtering by it
    if (query.clientId) {
      const client = await this.ClientModel.findOne({
        _id: query.clientId,
        ...tenantFilter,
      });
      if (!client) {
        throw new AppError(
          "Client not found.",
          HTTPSTATUS.NOT_FOUND,
          ErrorCode.CLIENT_NOT_FOUND,
        );
      }
      filter["client"] = query.clientId;
    }

    const [items, total] = await Promise.all([
      this.PowerOfAttorneyModel.find(filter)
        .populate(LIST_POPULATE as any)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.PowerOfAttorneyModel.countDocuments(filter),
    ]);

    return {
      items: await this.toApiResponseArray(items),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ── getPoaById ─────────────────────────────────────────────────────────────

  async getPoaById(
    req: Request,
    poaId: string,
  ): Promise<{ poa: PoaApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses the soft-delete hook — intentional (audit access)
    const poa = await this.PowerOfAttorneyModel.findOne({
      _id: poaId,
      ...tenantFilter,
    })
      .populate(LIST_POPULATE as any)
      .lean();

    if (!poa) {
      throw new AppError(
        "POA not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.POA_NOT_FOUND,
      );
    }

    return { poa: await this.toApiResponse(poa) };
  }

  // ── getPoasByClient ────────────────────────────────────────────────────────

  async getPoasByClient(
    req: Request,
    clientId: string,
  ): Promise<{ poas: PoaApiResponse[] }> {
    const tenantFilter = getTenantFilter(req);

    // Verify client belongs to this tenant
    const client = await this.ClientModel.findOne({
      _id: clientId,
      ...tenantFilter,
    });
    if (!client) {
      throw new AppError(
        "Client not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CLIENT_NOT_FOUND,
      );
    }

    // No pagination — a client rarely has more than a handful of POAs
    const poas = await this.PowerOfAttorneyModel.find({
      ...tenantFilter,
      client: clientId,
      isDeleted: false,
    })
      .populate(LIST_POPULATE as any)
      .sort({ createdAt: -1 })
      .lean();

    return { poas: await this.toApiResponseArray(poas) };
  }

  // ── updatePoa ──────────────────────────────────────────────────────────────

  async updatePoa(
    req: Request,
    poaId: string,
    dto: UpdatePoaInput,
    file?: Express.Multer.File,
  ): Promise<{ poa: PoaApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    const poa = await this.PowerOfAttorneyModel.findOne({
      _id: poaId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!poa) {
      throw new AppError(
        "POA not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.POA_NOT_FOUND,
      );
    }

    // Handle document replacement — delete old before uploading new (§4.19)
    if (file) {
      if (poa.storageKey && poa.storageProvider && poa.storageExt) {
        await getProvider(poa.storageProvider as StorageProvider)
          .delete(poa.storageKey, poa.storageExt)
          .catch((e) =>
            console.warn(
              "[PoaService.updatePoa] Old file cleanup failed during update:",
              e,
            ),
          );
      }
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      const key = `poa-documents/${tenantFilter.tenant}-${poa.poaNumber}-${poa.poaYear}.${safeName.split(".").pop()}`;
      const result = await getActiveProvider().upload(
        file.buffer,
        key,
        file.mimetype,
      );
      poa.storageKey = result.storageKey;
      poa.storageProvider = result.provider;
      poa.storageExt = result.storageExt;
    }

    // Architecture decision §4.22: `client`, `tenant`, and `createdBy` are
    // immutable after creation. They are never spread from the dto onto the document.
    // The Zod schema already omits `client`, but we guard defensively here as well.
    const { ...allowedUpdates } = dto as any;
    delete allowedUpdates.client;
    delete allowedUpdates.tenant;
    delete allowedUpdates.createdBy;

    Object.assign(poa, allowedUpdates);

    try {
      await poa.save();
    } catch (err) {
      rethrowDuplicate(err);
    }

    const populated = await this.PowerOfAttorneyModel.findById(poa._id)
      .populate(LIST_POPULATE as any)
      .lean();

    return { poa: await this.toApiResponse(populated!) };
  }

  // ── togglePoaStatus ────────────────────────────────────────────────────────

  async togglePoaStatus(
    req: Request,
    poaId: string,
    isActive: boolean,
  ): Promise<{ poa: Pick<PoaApiResponse, "_id" | "isActive"> }> {
    const tenantFilter = getTenantFilter(req);

    const poa = await this.PowerOfAttorneyModel.findOne({
      _id: poaId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!poa) {
      throw new AppError(
        "POA not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.POA_NOT_FOUND,
      );
    }

    poa.isActive = isActive;
    await poa.save();

    return { poa: { _id: poa._id, isActive: poa.isActive } };
  }

  // ── deletePoa ──────────────────────────────────────────────────────────────

  async deletePoa(req: Request, poaId: string): Promise<null> {
    const tenantFilter = getTenantFilter(req);

    const poa = await this.PowerOfAttorneyModel.findOne({
      _id: poaId,
      ...tenantFilter,
    });

    if (!poa || poa.isDeleted) {
      throw new AppError(
        "POA not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.POA_NOT_FOUND,
      );
    }

    // TD-15: Physical Cloudinary file is NOT deleted here.
    // documentPublicId is preserved on the soft-deleted record so a scheduled
    // cleanup job (Sprint 12) can sweep poa-documents for orphaned files.
    // To physically delete: await deleteFromCloudinary(poa.documentPublicId)
    // — only do this in the cleanup job, NOT in the user-facing soft-delete path.

    poa.isDeleted = true;
    poa.deletedAt = new Date();
    poa.isActive = false;
    await poa.save();

    return null;
  }
}
