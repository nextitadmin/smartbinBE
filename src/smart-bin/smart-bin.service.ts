import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  BinType,
  DEFAULT_SMART_BIN_AMOUNT,
  SmartBin,
  SmartBinAttributes,
  SmartBinPaymentStatus,
  SmartbinDocument,
  SmartbinStatus,
  PaymentMethod as SmartBinPaymentMethod,
} from '@models/smart-bin.model';
import { Resident } from '@models/users/resident.model';
import { Agent } from '@models/users/agent.model';
import { Corporate } from '@models/users/corporate.model';
import { FacilityManager } from '@models/users/facility-manager.model';
import { Bill } from '@models/bill.model';
import { Wallet } from '@models/wallet.model';
import {
  ServiceType,
  PaymentMethod as TransactionPaymentMethod,
  Transaction,
  TransactionAttributes,
  TransactionStatus,
} from '@models/transaction.model';
import { AuthUser } from '@common/types';
import {
  AgentBinApplicationFilter,
  BinAppDto,
  CreateApplicationDto,
  CreateBusinessApplicationDto,
  CreateFacilityApplicationDto,
  DeliveryData,
  GetApplicationsDto,
  GetDeliveredApplicationsDto,
  GetTeamMemberBinsFilterDto,
  orderBinsDto,
  scheduleDeliveryDto,
} from './dto/binAppDto';
import { SmartBinApplicationStatus, UserRole } from '@models/types';
import { escapeRegex, generateRandomChars } from '@common/utils';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  InAppNotificationEvents,
  SendInAppEvent,
  MailNotificationEvents,
  SendEmailEvent,
} from '@src/notification/dto/event';
import { NotificationType } from '@models/notification.model';
import { events } from '@common/constants';
import { NotificationEvent } from '@src/notification/dto/notification.event';
import { Facility } from '@models/facilities';
import { CustomerType } from '@models/report.model';
import { Paging } from '@common/http';
import { TeamMember } from '@models/team.model';
import { LAGOS_LGAS } from '@src/utility/utility.constants';
import { timestamp } from 'rxjs';
import { IsPhoneNumber } from 'class-validator';
import { Lga } from '@models/lgas.model';
import { MdaPaymentService } from '@src/payment/mda-payment.service';
import { ServiceChargeService } from '@src/service-charge/service-charge.service';
import { ServiceChargeKey } from '@models/service-charge.model';

@Injectable()
export class SmartBinService {
  private readonly logger = new Logger(SmartBinService.name);

  constructor(
    @InjectModel(SmartBin.name) private readonly smartbinModel: Model<SmartBin>,
    @InjectModel(Resident.name) private readonly residentModel: Model<Resident>,
    @InjectModel(Agent.name) private readonly agentModel: Model<Agent>,
    @InjectModel(Corporate.name)
    private readonly corporateModel: Model<Corporate>,
    @InjectModel(FacilityManager.name)
    private readonly facilityModel: Model<FacilityManager>,
    @InjectModel(Bill.name) private readonly billModel: Model<Bill>,
    @InjectModel(Wallet.name) private readonly walletModel: Model<Wallet>,
    @InjectModel(Facility.name) private readonly facility: Model<Facility>,
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<Transaction>,
    private readonly eventEmitter: EventEmitter2,
    @InjectModel(TeamMember.name)
    private readonly teamMemberModel: Model<TeamMember>,
    @InjectModel(Lga.name) private readonly lgaModel: Model<Lga>,
    private readonly mdaPaymentService: MdaPaymentService,
    private readonly serviceChargeService: ServiceChargeService,
  ) { }

  async getResidentBinApplication(residentId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;
    const [applications, total] = await Promise.all([
      this.smartbinModel
        .find({
          userId: new Types.ObjectId(residentId),
          customerType: UserRole.Resident,
        })
        .populate('payment')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments({
        userId: new Types.ObjectId(residentId),
        customerType: UserRole.Resident,
      }),
    ]);

    return {
      data: applications.map((application) =>
        this.withPaymentStatus(application),
      ),
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  async getSmartBinAmount() {
    return {
      amount: await this.serviceChargeService.getAmount(ServiceChargeKey.SmartBin),
    };
  }

  async createBinApplication({
    accountId,
    accountType,
    applicationData,
  }: {
    accountId: string;
    accountType: UserRole;
    applicationData: CreateBusinessApplicationDto;
  }) {
    if (applicationData.transactionReference) {
      const successfulCharge = await this.transactionModel.exists({
        transactionReference: applicationData.transactionReference,
        userId: accountId,
        userType: accountType,
        status: TransactionStatus.Successful,
      });

      if (!successfulCharge) {
        throw new BadRequestException(
          'Invalid transaction reference. Please ensure the transaction was successful.',
        );
      }
    }

    const generateTransactionRef = generateRandomChars(10, 'alphanum');
    const smartBinAmount = await this.serviceChargeService.getAmount(
      ServiceChargeKey.SmartBin,
    );
    const lgaObjectId = await this.resolveLgaId(
      applicationData.localGovernmentArea,
    );
    const newBinApplication = await Promise.all([
      this.smartbinModel.create({
        userId: String(accountId),
        customerType: accountType,
        transactionReference:
          applicationData.transactionReference || generateTransactionRef,
        branchId: applicationData.branchId,
        ...applicationData,
        ...(lgaObjectId ? { lga_id: lgaObjectId } : {}),
        amount: smartBinAmount,
        paymentStatus: applicationData.transactionReference
          ? SmartBinPaymentStatus.Successful
          : SmartBinPaymentStatus.Unpaid,
        applicationHistory: [
          {
            timestamp: new Date(),
            status: SmartBinApplicationStatus.Pending,
            description: 'Application successful awaiting approval',
          },
        ],
      }),
      this.transactionModel.create({
        userId: String(accountId),
        transactionReference: generateTransactionRef,
        userType: accountType,
        amount: smartBinAmount,
        service: ServiceType.SmartBinPurchase,
        status: applicationData.transactionReference
          ? TransactionStatus.Successful
          : TransactionStatus.Pending,
        meta: {
          branch: applicationData?.branch,
          customerName: applicationData?.customerName,
          tenantName: applicationData?.tenantName,
          receiptId: applicationData.receiptId,
        },
      }),
    ]);

    const checkout = applicationData.transactionReference
      ? null
      : await this.mdaPaymentService.openCheckout(generateTransactionRef);

    return {
      application: newBinApplication,
      transactionReference: generateTransactionRef,
      ...(checkout && {
        billReference: checkout.billReference,
        paymentUrl: checkout.paymentUrl,
        agencyCode: checkout.agencyCode,
        revenueCode: checkout.revenueCode,
      }),
    };
  }

  // For FAcilityManager
  async getFacilityManagerBinApplication(facilityManagerId: string) {
    const [applications] = await Promise.all([
      this.smartbinModel
        .find({
          userId: new Types.ObjectId(facilityManagerId),
          customerType: UserRole.Facility,
        })
        .populate('payment')
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    return applications.map((application) =>
      this.withPaymentStatus(application),
    );
  }
  async getFacilityBinApplication(facilityMgrId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;

    const [applications, total] = await Promise.all([
      this.smartbinModel
        .find({
          userId: new Types.ObjectId(facilityMgrId),
          customerType: UserRole.Facility,
        })
        .populate('payment')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments({
        userId: new Types.ObjectId(facilityMgrId),
        customerType: UserRole.Facility,
      }),
    ]);

    return {
      data: applications.map((application) =>
        this.withPaymentStatus(application),
      ),
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }
  async createFacilityBinApplication({
    accountId,
    accountType,
    applicationData,
  }: {
    accountId: string;
    accountType: UserRole;
    applicationData: CreateFacilityApplicationDto;
  }) {
    if (!applicationData.facilityId) {
      throw new BadRequestException('facilityId is required');
    }

    if (!Types.ObjectId.isValid(applicationData.facilityId)) {
      throw new BadRequestException('facilityId is invalid');
    }

    const facilty = await this.facility.findById(applicationData.facilityId);
    if (!facilty) {
      throw new NotFoundException('Facility not found');
    }

    const smartBinAmount = await this.serviceChargeService.getAmount(
      ServiceChargeKey.SmartBin,
    );
    const payload: any = {
      userId: String(accountId),
      customerType: accountType,
      transactionReference:
        applicationData.transactionReference || generateRandomChars(10, 'alphanum'),
      facilityId: facilty._id,
      binId: `#${generateRandomChars(4, 'number')}`,
      ...applicationData,
      amount: smartBinAmount,
      paymentStatus: applicationData.transactionReference
        ? SmartBinPaymentStatus.Successful
        : SmartBinPaymentStatus.Unpaid,
      applicationHistory: [
        {
          timestamp: new Date(),
          status: SmartBinApplicationStatus.Pending,
          description: 'Application successful awaiting approval',
        },
      ],
    };

    const lgaId = await this.resolveLgaId(
      (applicationData as any).localGovernmentArea ||
        (applicationData as any).localGovernment,
    );
    if (lgaId) {
      payload.lga_id = lgaId;
      delete payload.localGovernmentArea;
      delete payload.localGovernment;
    }

    const generateTransactionRef = payload.transactionReference;
    const newBinApplication = await Promise.all([
      this.smartbinModel.create(payload),
      this.transactionModel.create({
        userId: String(accountId),
        transactionReference: generateTransactionRef,
        userType: accountType,
        amount: smartBinAmount,
        service: ServiceType.SmartBinPurchase,
        status: applicationData.transactionReference
          ? TransactionStatus.Successful
          : TransactionStatus.Pending,
        meta: {
          receiptId: applicationData.receiptId,
          buildingName: facilty.buildingName,
        },
      }),
    ]);

    const checkout = applicationData.transactionReference
      ? null
      : await this.mdaPaymentService.openCheckout(generateTransactionRef);

    return {
      application: newBinApplication,
      transactionReference: generateTransactionRef,
      ...(checkout && {
        billReference: checkout.billReference,
        paymentUrl: checkout.paymentUrl,
        agencyCode: checkout.agencyCode,
        revenueCode: checkout.revenueCode,
      }),
    };
  }

  async getAgentBinApplication(
    filter: AgentBinApplicationFilter,
  ): Promise<any> {
    const page = filter.page ?? 1;
    const limit = filter.limit ?? 10;
    const skip = (page - 1) * limit;

    const query = { agentId: new Types.ObjectId(filter.agentId) };

    const [applications, total] = await Promise.all([
      this.smartbinModel
        .find(query)
        .populate('payment')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments(query),
    ]);

    const data = await Promise.all(
      applications.map(async (app) => {
        let customerName = app.name || app.businessName;
        if (!customerName && app.userId) {
          if (app.customerType === 'Resident') {
            const user = await this.residentModel
              .findById(app.userId, 'firstName lastName')
              .lean();
            customerName = `${user.firstName} ${user.lastName}`;
          } else if (app.customerType === 'Corporate') {
            const corp = await this.corporateModel
              .findById(app.userId, 'businessName')
              .lean();
            customerName = corp?.businessName;
          }
        }

        return this.withPaymentStatus({
          customerName,
          ...app,
        });
      }),
    );

    return {
      data,
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  async getCorporateBinApplication(corporateId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;

    const [applications, total] = await Promise.all([
      this.smartbinModel
        .find({
          userId: new Types.ObjectId(corporateId),
          customerType: UserRole.Corporate,
        })
        .populate('payment')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments({
        userId: new Types.ObjectId(corporateId),
        customerType: UserRole.Corporate,
      }),
    ]);

    return {
      data: applications.map((application) =>
        this.withPaymentStatus(application),
      ),
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  async getBinApplicationsByUserId(userId: string, userType: string) {
    const smartbins = await this.smartbinModel
      .find({ userId: userId, customerType: userType })
      .populate('payment')
      .sort({ createdAt: -1 })
      .lean();
    if (!smartbins || smartbins.length === 0) {
      throw new NotFoundException('No bin applications found for this user');
    }
    return smartbins.map((application) => this.withPaymentStatus(application));
  }

  private estimateAnnualSubscription(bills: Bill[]): number {
    const total = bills.reduce((sum, bill) => sum + bill.amount, 0);
    return total * 12; // Assuming the bills are monthly
  }

  async getSmartBinOverview(filters?: { year?: number; binType?: BinType }) {
    const matchStage: any = {};

    if (filters?.year) {
      const year = Number(filters.year);
      const startDate = new Date(year, 0, 1);
      const endDate = new Date(year + 1, 0, 1);
      matchStage.createdAt = { $gte: startDate, $lt: endDate };
    }

    if (filters?.binType) {
      matchStage.binType = filters.binType;
    }

    const applications = await this.smartbinModel
      .find(matchStage)
      .populate('lga_id', 'name')
      .sort({ createdAt: -1 })
      .lean();
    const totalApplications = applications.length;
    const deliveredApplications = applications.filter((app) =>
      [SmartbinStatus.Delivered, SmartbinStatus.Activated].includes(
        app.status as SmartbinStatus,
      ),
    ).length;
    const allLgas = await this.lgaModel.find().select('_id name').lean();
    const lgaNameById = new Map(
      allLgas.map((lga) => [String(lga._id), lga.name]),
    );

    const resolvedApplications = await Promise.all(
      applications.map(async (app) => {
        const populatedLga = app?.lga_id as any;
        let lgaId = populatedLga?._id
          ? String(populatedLga._id)
          : populatedLga
            ? String(populatedLga)
            : null;
        let lgaName = populatedLga?.name || (lgaId ? lgaNameById.get(lgaId) : null);

        if (!lgaName) {
          const customerLgaId = await this.inferCustomerLgaId(
            app.userId as Types.ObjectId,
            app.customerType as UserRole,
          );
          if (customerLgaId) {
            lgaId = customerLgaId;
            lgaName = lgaNameById.get(customerLgaId) || null;
          }
        }

        return { app, lgaId, lgaName };
      }),
    );

    const lgaCounts = new Map<string, number>();
    resolvedApplications.forEach(({ lgaId }) => {
      if (!lgaId) return;
      lgaCounts.set(lgaId, (lgaCounts.get(lgaId) || 0) + 1);
    });

    const smartbinUsersByLGA = allLgas.map((lga) => ({
      lga_id: String(lga._id),
      lgaName: lga.name,
      count: lgaCounts.get(String(lga._id)) || 0,
    }));

    smartbinUsersByLGA.sort((a, b) => b.count - a.count);

    const deliveredStatuses = [
      SmartbinStatus.Delivered,
      SmartbinStatus.Activated,
    ];
    const recentlyDelivered = resolvedApplications
      .filter(({ app }) =>
        deliveredStatuses.includes(app.status as SmartbinStatus),
      )
      .sort((a, b) => {
        const aTime = new Date(
          a.app.deliveredOn || a.app.updatedAt || a.app.createdAt || 0,
        ).getTime();
        const bTime = new Date(
          b.app.deliveredOn || b.app.updatedAt || b.app.createdAt || 0,
        ).getTime();
        return bTime - aTime;
      })
      .slice(0, 5);

    const records = await Promise.all(
      recentlyDelivered.map(async ({ app, lgaName }) => {
        const customerName = await this.inferCustomerName(
          app.userId as Types.ObjectId,
          app.customerType as UserRole,
        );

        const statusDates = this.extractStatusDates(app.applicationHistory);

        return {
          id: String(app._id),
          customerName,
          deliveredBy: app?.assignedTo || null,
          date: app.deliveredOn || app.updatedAt || app.createdAt,
          address: app.address,
          binType: app.binType,
          binId: app.binId,
          quantity: app.quantity || 1,
          lga: lgaName || null,
          status: app.status,
          dateAssigned:
            statusDates[SmartbinStatus.ScheduledForDelivery] || null,
          dateDelivered:
            statusDates[SmartbinStatus.Delivered] || app?.deliveredOn || null,
        };
      }),
    );

    return {
      totalApplications,
      deliveredApplications,
      smartbinUsersByLGA,
      records,
    };
  }

  async getAdminSmartbinOverview(filters?: {
    year?: number;
    binType?: BinType;
  }) {
    const query: any = {};

    if (filters?.year) {
      const year = Number(filters.year);
      const startDate = new Date(year, 0, 1);
      const endDate = new Date(year + 1, 0, 1);
      query.createdAt = { $gte: startDate, $lt: endDate };
    }

    if (filters?.binType) {
      query.binType = filters.binType;
    }

    const [totalSmartbinUsers, smartbinRequests, deliveredSmartbins] =
      await Promise.all([
        this.smartbinModel.distinct('userId').then((ids) => ids.length),
        this.smartbinModel.countDocuments(query),
        this.smartbinModel.countDocuments({
          ...query,
          status: SmartbinStatus.Delivered,
        }),
      ]);

    const allLgas = await this.lgaModel.find().select('_id name').lean();

    const smartbinUsersByLGAFromDB = await this.smartbinModel.aggregate([
      {
        $match: query,
      },
      {
        $group: {
          _id: '$lga_id',
          count: { $sum: 1 },
        },
      },
    ]);

    const lgaCounts = new Map(
      smartbinUsersByLGAFromDB.map((item) => [String(item._id), item.count]),
    );

    // Map all LGAs with their counts (0 if no applications)
    const smartbinUsersByLGA = allLgas.map((lga) => ({
      lga_id: String(lga._id),
      lgaName: lga.name,
      count: lgaCounts.get(String(lga._id)) || 0,
    }));

    // Sort by count descending for better chart display
    smartbinUsersByLGA.sort((a, b) => b.count - a.count);

    return {
      totalSmartbinUsers,
      smartbinRequests,
      deliveredSmartbins,
      smartbinUsersByLGA,
    };
  }

  // delivered bins
  async getDeliveredSmartBins(filters: GetDeliveredApplicationsDto) {
    const { page = 1, limit = 10 } = filters || {};
    const skip = (page - 1) * limit;

    const query: any = { status: SmartbinStatus.Delivered };
    if (filters.type) {
      query.binType = filters.type;
    }

    if (filters.customerType) {
      query.customerType = filters.customerType;
    }

    if (filters.startDate && filters.endDate) {
      query.deliveredOn = {
        $gte: new Date(filters.startDate),
        $lte: new Date(filters.endDate),
      };
    }

    if (filters.search) {
      const searchRegex = { $regex: escapeRegex(filters.search), $options: 'i' };

      const [residentUsers, corporateUsers, agentUsers, facilityUsers] =
        await Promise.all([
          this.residentModel.find({
            $or: [{ firstName: searchRegex }, { lastName: searchRegex }],
          }),
          this.corporateModel.find({ businessName: searchRegex }),
          this.agentModel.find({
            $or: [{ firstName: searchRegex }, { lastName: searchRegex }],
          }),
          this.facilityModel.find({
            $or: [{ firstName: searchRegex }, { lastName: searchRegex }],
          }),
        ]);

      const userIds = [
        ...residentUsers.map((u) => u._id),
        ...corporateUsers.map((u) => u._id),
        ...agentUsers.map((u) => u._id),
        ...facilityUsers.map((u) => u._id),
      ];

      query.$or = [
        { userId: { $in: userIds } },
        { customerType: searchRegex },
        { address: searchRegex },
        { binType: searchRegex },
      ];
    }
    const [applications, total] = await Promise.all([
      this.smartbinModel
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments(query),
    ]);

    const records = await Promise.all(
      applications.map(async (app) => {
        const customerName = await this.inferCustomerName(
          app.userId as Types.ObjectId,
          app.customerType as UserRole,
        );
        return {
          id: String(app._id),
          customerName,
          assignedTo: app?.assignedTo,
          customerType: app?.customerType,
          date: app.deliveredOn,
          address: app.address,
          binType: app.binType,
          status: app.status,
          // lga: app.localGovernmentArea?.name || 'N/A',
        };
      }),
    );

    return {
      records,
      totalApplications: applications.length,
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  async getAllApplications(filters: GetApplicationsDto) {
    const { page = 1, limit = 10 } = filters || {};
    const skip = (page - 1) * limit;

    const query: any = {};
    if (filters.type) {
      query.binType = filters.type;
    }

    if (filters.customerType) {
      query.customerType = filters.customerType;
    }

    if (filters.status) {
      query.status = filters.status;
    }

    if (filters.startDate && filters.endDate) {
      query.deliveredOn = {
        $gte: new Date(filters.startDate),
        $lte: new Date(filters.endDate),
      };
    }

    if (filters.search) {
      const searchRegex = { $regex: escapeRegex(filters.search), $options: 'i' };

      const [residentUsers, corporateUsers, agentUsers, facilityUsers] =
        await Promise.all([
          this.residentModel.find({
            $or: [{ firstName: searchRegex }, { lastName: searchRegex }],
          }),
          this.corporateModel.find({ businessName: searchRegex }),
          this.agentModel.find({
            $or: [{ firstName: searchRegex }, { lastName: searchRegex }],
          }),
          this.facilityModel.find({
            $or: [{ firstName: searchRegex }, { lastName: searchRegex }],
          }),
        ]);

      const userIds = [
        ...residentUsers.map((u) => u._id),
        ...corporateUsers.map((u) => u._id),
        ...agentUsers.map((u) => u._id),
        ...facilityUsers.map((u) => u._id),
      ];

      query.$or = [
        { userId: { $in: userIds } },
        { customerType: searchRegex },
        { address: searchRegex },
        { binType: searchRegex },
      ];
    }
    const [applications, total] = await Promise.all([
      this.smartbinModel
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments(query),
    ]);

    const records = await Promise.all(
      applications.map(async (app) => {
        const customerName = await this.inferCustomerName(
          app.userId as Types.ObjectId,
          app.customerType as UserRole,
        );
        return {
          id: String(app._id),
          customerName,
          assignedTo: app?.assignedTo,
          customerType: app?.customerType,
          date: app.createdAt,
          address: app.address,
          binType: app.binType,
          // lga: app.localGovernmentArea,
          status: app.status,
        };
      }),
    );

    return {
      records,
      totalApplications: applications.length,
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  //get All bin Orders
  async getAllBinOrders(filters?: orderBinsDto) {
    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? 10;
    const skip = (page - 1) * limit;
    const [totalOrders, orderValueAgg, ongoingOrders, completedOrders] =
      await Promise.all([
        this.smartbinModel.countDocuments(),
        this.transactionModel.aggregate([
          {
            $match: {
              service: ServiceType.SmartBinPurchase,
              status: TransactionStatus.Successful,
            },
          },
          { $group: { _id: null, total: { $sum: '$amount' } } },
        ]),
        this.smartbinModel.countDocuments({
          status: { $in: [SmartbinStatus.Pending, SmartbinStatus.Approved] },
        }),
        this.smartbinModel.countDocuments({ status: SmartbinStatus.Delivered }),
      ]);

    const [orders, total] = await Promise.all([
      this.smartbinModel
        .find()
        .populate('payment')
        .skip(skip)
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments(),
    ]);

    const orderValue = orderValueAgg.length > 0 ? orderValueAgg[0].total : 0;

    const records = orders.map((order) => ({
      id: String(order._id),
      orderId: order.binId,
      name: order?.name,
      phoneNumber: order?.phoneNumber,
      // lga: order?.localGovernmentArea,
      orderDate: order.createdAt,
      status: order.status,
    }));

    return {
      summary: {
        totalOrders,
        orderValue,
        ongoingOrders,
        completedOrders,
      },
      orders: records,
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  // Assign team member to schedule delivery
  async scheduleDelivery(filters: scheduleDeliveryDto) {
    const smartbin = await this.smartbinModel.findById(filters.applicationId);
    if (!smartbin) {
      throw new NotFoundException('Bin application not found');
    }

    if (smartbin.status === SmartbinStatus.Delivered) {
      throw new BadRequestException(
        'This SmartBin has already been delivered.',
      );
    }

    const teamMember = await this.teamMemberModel.findById(
      filters.teamMemberId,
    );
    if (!teamMember) {
      throw new NotFoundException('Team member not found');
    }

    smartbin.status = SmartbinStatus.ScheduledForDelivery;
    smartbin.assignedTo = teamMember._id;
    smartbin.applicationHistory.push({
      timestamp: new Date(),
      status: SmartbinStatus.ScheduledForDelivery,
      description:
        filters.comment || `Scheduled for delivery by ${teamMember.name}`,
      updatedBy: teamMember._id,
      updatedByName: teamMember.name,
    });

    await smartbin.save();

    // 1️⃣ email notification
    this.eventEmitter.emit(
      MailNotificationEvents.Application.SmartBinUpdate,
      new SendEmailEvent({
        to: teamMember.email,
        from: '"LAWMA SMARTBIN" <' + process.env.MAIL_FROM + '>',
        subject: 'New SmartBin Delivery Assigned',
        context: {
          teamMember: teamMember.name,
          binId: smartbin.binId,
          address: smartbin.address,
          customer: smartbin.name || smartbin.businessName,
          comment: filters.comment,
        },
      }),
    );

    // 1️⃣ in-app notification
    this.eventEmitter.emit(
      events.notifications.created,
      new NotificationEvent({
        userId: String(teamMember.userId),
        title: 'SmartBin Delivery Scheduled',
        text: `You have been assigned to deliver SmartBin ${smartbin.binId}.`,
        type: NotificationType.SmartBinUpdate,
      }),
    );

    return {
      message: 'SmartBin delivery scheduled successfully',
      applicationId: filters.applicationId,
      status: smartbin.status,
      assignedTo: {
        id: teamMember._id,
        name: teamMember.name,
        email: teamMember.email,
        phoneNumber: teamMember.phoneNumber,
      },
      comment: filters.comment,
    };
  }

  // Get bin application by ID
  async getBinApplicationById(id: string) {
    const smartbin = await this.smartbinModel
      .findById(id)
      .populate('payment')
      .lean();
    if (!smartbin) {
      throw new NotFoundException('Bin application not found');
    }
    return this.withPaymentStatus(smartbin);
  }

  async updateStatus(orderId: string, newStatus: SmartbinStatus) {
    const statusMessages = {
      [SmartbinStatus.Pending]:
        'Your application has been received and is awaiting approval',
      [SmartbinStatus.Inventory]:
        'Your smart bin has been allocated in inventory',
      [SmartbinStatus.ScheduledForDelivery]:
        'Your smart bin has been scheduled for delivery',
      [SmartbinStatus.Delivered]: 'Your smart bin was delivered successfully',
      [SmartbinStatus.Activated]: 'Smart bin has been successfully activated',
    };

    const order = await this.smartbinModel.findOneAndUpdate(
      { _id: orderId },
      {
        $set: { status: newStatus },
        $push: {
          applicationHistory: {
            status: newStatus,
            timestamp: new Date(),
            description: statusMessages[newStatus],
          },
        },
      },
      { new: true },
    );

    if (!order) {
      throw new NotFoundException('Bin application not found');
    }

    return order;
  }

  private async resolveLgaId(value?: string) {
    if (!value) return null;

    if (Types.ObjectId.isValid(value) && String(new Types.ObjectId(value)) === value) {
      return new Types.ObjectId(value);
    }

    const lga = await this.lgaModel
      .findOne({ name: { $regex: `^${escapeRegex(value)}$`, $options: 'i' } })
      .select('_id')
      .lean();

    return lga?._id || null;
  }

  private async inferCustomerLgaId(
    userId: Types.ObjectId,
    customerType: UserRole,
  ): Promise<string | null> {
    let customer: any;
    if (customerType === UserRole.Resident) {
      customer = await this.residentModel.findById(userId).select('lgaId').lean();
    } else if (customerType === UserRole.Corporate) {
      customer = await this.corporateModel.findById(userId).select('lga').lean();
    } else if (customerType === UserRole.Agent) {
      customer = await this.agentModel.findById(userId).select('lgaId').lean();
    } else if (customerType === UserRole.Facility) {
      customer = await this.facilityModel.findById(userId).select('lgaId').lean();
    }

    const lgaId = customer?.lgaId || customer?.lga;
    return lgaId ? String(lgaId) : null;
  }

  private async inferCustomerName(
    userId: Types.ObjectId,
    customerType: UserRole,
  ): Promise<string> {
    let customer: any;
    if (customerType === UserRole.Resident) {
      customer = await this.residentModel
        .findById(userId)
        .select('firstName lastName email')
        .lean();
    } else if (customerType === UserRole.Corporate) {
      customer = await this.corporateModel
        .findById(userId)
        .select('businessName email')
        .lean();
    } else if (customerType === UserRole.Agent) {
      customer = await this.agentModel
        .findById(userId)
        .select('firstName lastName email')
        .lean();
    } else if (customerType === UserRole.Facility) {
      customer = await this.facilityModel
        .findById(userId)
        .select('firstName lastName email')
        .lean();
    }

    if (!customer) {
      return 'N/A';
    }

    if (customerType === UserRole.Corporate) {
      return customer.businessName || 'N/A';
    } else {
      return `${customer.firstName || ''} ${customer.lastName || ''}  ${customer.email || ''
        }`.trim();
    }
  }

  async getOrderTimeline(id: string) {
    const order = await this.smartbinModel
      .findOne({ _id: id })
      .select(
        'id businessName name email address applicationHistory createdAt userId customerType',
      )
      .lean();

    if (!order) throw new NotFoundException('Order not found');
    const customerName = await this.inferCustomerName(
      order.userId as Types.ObjectId,
      order.customerType as UserRole,
    );

    return {
      orderId: order._id,
      dateProcessed: order.createdAt,
      customerName: customerName,
      customerType: order.customerType,
      destination: order.address,
      timeline: order.applicationHistory.sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
      ),
    };
  }

  async deliverBin(applicationId: string, deliveryData: DeliveryData) {
    if (!deliveryData.agreeToReceive) {
      throw new BadRequestException(
        'Receiver must agree to the delivery terms',
      );
    }

    const smartbin = await this.smartbinModel.findById(applicationId);
    if (!smartbin) {
      throw new NotFoundException('Bin application not found');
    }

    if (smartbin.status === SmartbinStatus.Delivered) {
      throw new BadRequestException('This SmartBin has already been delivered');
    }

    smartbin.status = SmartbinStatus.Delivered;
    smartbin.deliveredOn = new Date();
    smartbin.receiverName = deliveryData.receiverName;
    smartbin.receiverType = deliveryData.receiverType;
    smartbin.applicationHistory.push({
      timestamp: new Date(),
      status: SmartbinStatus.Delivered,
      description: `Delivered to ${deliveryData.receiverName} (${deliveryData.receiverType})`,
    });
    smartbin.applicationHistory.push({
      timestamp: new Date(),
      status: SmartbinStatus.Delivered,
      description: `Delivered to ${deliveryData.receiverName} (${deliveryData.receiverType})`,
      updatedBy: smartbin.assignedTo,
      updatedByName: deliveryData.deliveredBy,
    });

    await smartbin.save();

    return {
      message: 'SmartBin delivered successfully',
      applicationId: applicationId,
      status: smartbin.status,
      deliveredOn: smartbin.deliveredOn,
      deliveredBy: smartbin.deliveredBy,
      receiverName: deliveryData.receiverName,
      receiverType: deliveryData.receiverType,
    };
  }

  async getBinApplicationDetails(applicationId: string) {
    const smartBin = await this.smartbinModel
      .findById(applicationId)
      .populate('payment')
      .populate('lga_id', 'name')
      .lean();

    if (!smartBin) {
      throw new NotFoundException('Bin application not found');
    }

    const customerName = await this.inferCustomerName(
      smartBin.userId as Types.ObjectId,
      smartBin.customerType as UserRole,
    );

    const statusDates = this.extractStatusDates(smartBin.applicationHistory);
    const statusUpdaters = this.extractStatusUpdaters(
      smartBin.applicationHistory,
    );

    const data = {
      id: String(smartBin._id),
      binId: smartBin?.binId,
      status: smartBin?.status,
      createdAt: smartBin?.createdAt,

      customerName,
      email: smartBin?.email,
      customerType: smartBin?.customerType,
      phoneNumber: smartBin?.phoneNumber,

      address: smartBin?.address,
      lga: (smartBin?.lga_id as any)?.name || null,

      binType: smartBin?.binType,
      quantity: smartBin?.quantity || 1,

      deliveredBy: smartBin?.deliveredBy || null,
      assignedTo: smartBin?.assignedTo || null,
      receiverName: smartBin?.receiverName || null,
      receiverType: smartBin?.receiverType || null,

      datePending:
        statusDates[SmartbinStatus.Pending] || smartBin?.createdAt || null,
      dateAddedToInventory: statusDates[SmartbinStatus.Inventory] || null,
      dateAssigned: statusDates[SmartbinStatus.ScheduledForDelivery] || null,
      dateDelivered:
        statusDates[SmartbinStatus.Delivered] || smartBin?.deliveredOn || null,
      dateActivated: statusDates[SmartbinStatus.Activated] || null,

      updatedByInventory: statusUpdaters[SmartbinStatus.Inventory] || null,
      updatedByDelivery: statusUpdaters[SmartbinStatus.Delivered] || null,
      updatedByActivated: statusUpdaters[SmartbinStatus.Activated] || null,

      applicationHistory: smartBin?.applicationHistory || [],
      payment: (smartBin as any)?.payment || null,
      paymentStatus: this.resolvePaymentStatus(smartBin),
      transactionReference: smartBin?.transactionReference,
    };

    return { data };
  }

  private extractStatusUpdaters(
    applicationHistory: Array<{
      timestamp: Date;
      status: string;
      description: string;
      updatedBy?: Types.ObjectId;
      updatedByName?: string;
    }>,
  ): Record<string, { name: string }> {
    const statusUpdaters: Record<string, { name: string }> = {};

    if (!Array.isArray(applicationHistory)) {
      return statusUpdaters;
    }

    for (const entry of applicationHistory) {
      if (!statusUpdaters[entry.status]) {
        statusUpdaters[entry.status] = {
          name: entry.updatedByName ?? null,
        };
      }
    }

    return statusUpdaters;
  }

  private extractStatusDates(
    applicationHistory: Array<{
      timestamp: Date;
      status: string;
      description: string;
    }>,
  ): Record<string, Date> {
    const statusDates: Record<string, Date> = {};

    if (!applicationHistory || !Array.isArray(applicationHistory)) {
      return statusDates;
    }

    for (const entry of applicationHistory) {
      if (!statusDates[entry.status]) {
        statusDates[entry.status] = entry.timestamp;
      }
    }

    return statusDates;
  }

  async deleteBinApplication(applicationId: string) {
    const smartBin:
      | (SmartbinDocument & { payment: TransactionAttributes })
      | any = await this.smartbinModel
        .findById(applicationId)
        .populate('payment');

    if (!smartBin) {
      throw new NotFoundException('Bin application not found');
    }

    if (
      smartBin.payment &&
      smartBin.payment.status === TransactionStatus.Successful
    ) {
      throw new BadRequestException('Application already paid!');
    }

    await smartBin.deleteOne();
    return { message: 'Bin application deleted successfully' };
  }

  /////////////////////////////////PARTNERS DASHBOARD///////////////////////////////////

  async getSmartBinPartnersDashboard() {
    const [
      totalSmartbinOrders,
      totalDeliveredSmartbins,
      totalRevenueAgg,
      ongoingDeliveries,
    ] = await Promise.all([
      this.smartbinModel.countDocuments(),
      this.smartbinModel.countDocuments({
        status: SmartbinStatus.Delivered,
      }),
      this.transactionModel.aggregate([
        {
          $match: {
            service: ServiceType.SmartBinPurchase,
            status: TransactionStatus.Successful,
          },
        },
        {
          $group: { _id: null, total: { $sum: '$amount' } },
        },
      ]),
      this.smartbinModel
        .find({
          status: { $in: [SmartbinStatus.Pending, SmartbinStatus.Approved] },
        })
        .populate('lga_id', 'name')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const totalRevenue =
      totalRevenueAgg.length > 0 ? totalRevenueAgg[0].total : 0;

    const pendingList = await Promise.all(
      ongoingDeliveries.map(async (order) => {
        const customerName = await this.inferCustomerName(
          order.userId as Types.ObjectId,
          order.customerType as UserRole,
        );

        const statusDates = this.extractStatusDates(order.applicationHistory);

        return {
          id: String(order._id),
          orderId: order.binId,
          customerName: customerName || order.name || order.businessName,
          phoneNumber: order.phoneNumber,
          email: order.email,
          address: order.address,
          lga: (order?.lga_id as any)?.name || null,
          lga_id: order?.lga_id ? String((order.lga_id as any)._id) : null,
          binType: order.binType,
          quantity: order.quantity || 1,
          orderDate: order.createdAt,
          status: order.status,
          datePending:
            statusDates[SmartbinStatus.Pending] || order.createdAt || null,
          dateApproved: statusDates[SmartbinStatus.Approved] || null,
        };
      }),
    );

    return {
      totalSmartbinOrders,
      totalDeliveredSmartbins,
      totalRevenue,
      pendingList,
    };
  }
  /////////////////// TEAM MEMBER DASHBOARD ////////////////////////////
  // smartbin Team Member

  async getsmartBinTeamMemberDashboard(partnerId: string) {
    const assignedBins = await this.smartbinModel
      .find({ assignedTo: partnerId })
      .populate('lga_id', 'name')
      .lean();

    const totalOrders = assignedBins.length;
    const totalDelivered = assignedBins.filter(
      (b) => b.status === SmartbinStatus.Delivered,
    ).length;

    const pendingDeliveries = assignedBins.filter((b) =>
      [
        SmartbinStatus.Pending,
        SmartbinStatus.Approved,
        SmartbinStatus.ScheduledForDelivery,
      ].includes(b.status),
    );

    const transactionRefs = assignedBins
      .map((b) => b.transactionReference)
      .filter(Boolean);

    let totalAmountGenerated = 0;
    if (transactionRefs.length > 0) {
      const transactions = await this.transactionModel.find({
        transactionReference: { $in: transactionRefs },
        service: ServiceType.SmartBinPurchase,
        status: TransactionStatus.Successful,
      });

      totalAmountGenerated = transactions.reduce(
        (sum, tx) => sum + tx.amount,
        0,
      );
    }

    const pendingList = await Promise.all(
      pendingDeliveries.map(async (order) => {
        const customerName = await this.inferCustomerName(
          order.userId as Types.ObjectId,
          order.customerType as UserRole,
        );

        const statusDates = this.extractStatusDates(order.applicationHistory);
        const statusUpdaters = this.extractStatusUpdaters(
          order.applicationHistory,
        );

        return {
          id: String(order._id),
          orderId: order.binId,
          customerName: customerName || order.name || order.businessName,
          phoneNumber: order.phoneNumber,
          email: order.email,
          address: order.address,
          lga: (order?.lga_id as any)?.name || null,
          lga_id: order?.lga_id ? String((order.lga_id as any)._id) : null,
          binType: order.binType,
          quantity: order.quantity || 1,
          dateAssigned:
            statusDates[SmartbinStatus.ScheduledForDelivery] || null,
          assignedBy:
            statusUpdaters[SmartbinStatus.ScheduledForDelivery]?.name ||
            'Lawma Admin',
          status: order.status,
        };
      }),
    );

    return {
      totalOrders,
      totalDelivered,
      totalAmountGenerated,
      pendingDeliveries: pendingList,
    };
  }
  async getTeamMemberDeliveredBins(
    teamMemberId: string,
    filters?: {
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? 10;
    const skip = (page - 1) * limit;

    const query: any = {
      $or: [
        { assignedTo: teamMemberId },
        { assignedTo: new Types.ObjectId(teamMemberId) },
      ],
      status: SmartbinStatus.Delivered,
    };

    if (filters?.startDate && filters?.endDate) {
      query.deliveredOn = {
        $gte: new Date(filters.startDate),
        $lte: new Date(filters.endDate),
      };
    }

    const [bins, total] = await Promise.all([
      this.smartbinModel
        .find(query)
        .populate('lga_id', 'name')
        .populate('payment')
        .sort({ deliveredOn: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments(query),
    ]);

    const records = await Promise.all(
      bins.map(async (bin) => {
        const customerName = await this.inferCustomerName(
          bin.userId as Types.ObjectId,
          bin.customerType as UserRole,
        );

        const statusDates = this.extractStatusDates(bin.applicationHistory);
        const statusUpdaters = this.extractStatusUpdaters(
          bin.applicationHistory,
        );

        return {
          id: String(bin._id),
          binId: bin.binId,
          status: bin.status,

          // Customer info
          customerName: customerName || bin.name || bin.businessName,
          customerType: bin.customerType,
          email: bin.email,
          phoneNumber: bin.phoneNumber,

          // Location info
          address: bin.address,
          lga: (bin?.lga_id as any)?.name || null,
          lga_id: bin?.lga_id ? String((bin.lga_id as any)._id) : null,

          // Bin info
          binType: bin.binType,
          quantity: bin.quantity || 1,

          // Receiver info
          receiverName: bin.receiverName || null,
          receiverType: bin.receiverType || null,

          // Dates
          orderDate: bin.createdAt,
          dateAssigned:
            statusDates[SmartbinStatus.ScheduledForDelivery] || null,
          dateDelivered:
            statusDates[SmartbinStatus.Delivered] || bin.deliveredOn || null,

          // Updater
          deliveredBy: statusUpdaters[SmartbinStatus.Delivered]?.name || null,
        };
      }),
    );

    return {
      totalDelivered: total,
      records,
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  async getTeamMemberActivatedBins(
    teamMemberId: string,
    filters?: GetTeamMemberBinsFilterDto,
  ) {
    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? 10;
    const skip = (page - 1) * limit;

    const query: any = {
      $or: [
        { assignedTo: teamMemberId },
        { assignedTo: new Types.ObjectId(teamMemberId) },
      ],
      status: SmartbinStatus.Activated,
    };

    if (filters?.startDate && filters?.endDate) {
      query.updatedAt = {
        $gte: new Date(filters.startDate),
        $lte: new Date(filters.endDate),
      };
    }

    const [bins, total] = await Promise.all([
      this.smartbinModel
        .find(query)
        .populate('lga_id', 'name')
        .populate('payment')
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.smartbinModel.countDocuments(query),
    ]);

    const records = await Promise.all(
      bins.map(async (bin) => {
        const customerName = await this.inferCustomerName(
          bin.userId as Types.ObjectId,
          bin.customerType as UserRole,
        );

        const statusDates = this.extractStatusDates(bin.applicationHistory);
        const statusUpdaters = this.extractStatusUpdaters(
          bin.applicationHistory,
        );

        return {
          id: String(bin._id),
          binId: bin.binId,
          status: bin.status,

          customerName: customerName || bin.name || bin.businessName,
          customerType: bin.customerType,
          email: bin.email,
          phoneNumber: bin.phoneNumber,

          address: bin.address,
          lga: (bin?.lga_id as any)?.name || null,
          lga_id: bin?.lga_id ? String((bin.lga_id as any)._id) : null,

          binType: bin.binType,
          quantity: bin.quantity || 1,

          orderDate: bin.createdAt,
          dateDelivered:
            statusDates[SmartbinStatus.Delivered] || bin.deliveredOn || null,
          dateActivated: statusDates[SmartbinStatus.Activated] || null,

          activatedBy: statusUpdaters[SmartbinStatus.Activated]?.name || null,
        };
      }),
    );

    return {
      totalActivated: total,
      records,
      paging: {
        total,
        page,
        pages: Math.ceil(total / limit),
        size: limit,
      },
    };
  }

  async reconcilePendingApplicationPayments() {
    const startedAt = Date.now();
    const applications = await this.smartbinModel
      .find({
        status: {
          $nin: [SmartbinStatus.Cancelled, SmartbinStatus.Declined],
        },
        $or: [
          { paymentStatus: { $exists: false } },
          { paymentStatus: null },
          { paymentStatus: { $ne: SmartBinPaymentStatus.Successful } },
        ],
      })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

    let paidCount = 0;
    let syncedCount = 0;

    for (const application of applications) {
      try {
        const result = await this.reconcileApplicationPayment(application);
        if (result === 'paid') {
          paidCount += 1;
        } else if (result === 'synced') {
          syncedCount += 1;
        }
      } catch (error) {
        this.logger.error(
          `Failed to reconcile Smart Bin application ${application._id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }

    return {
      matchedCount: applications.length,
      paidCount,
      syncedCount,
      durationMs: Date.now() - startedAt,
    };
  }

  private async reconcileApplicationPayment(application: any) {
    const paidTransaction =
      await this.findPaidTransactionForApplication(application);

    if (paidTransaction) {
      await this.markApplicationPaid(application, paidTransaction);
      return 'paid';
    }

    const linkedTransaction = await this.findLinkedTransaction(application);
    if (!linkedTransaction) {
      if (application.paymentStatus === SmartBinPaymentStatus.Pending) {
        await this.smartbinModel.updateOne(
          { _id: application._id },
          { $set: { paymentStatus: SmartBinPaymentStatus.Unpaid } },
        );
        return 'synced';
      }
      return 'unpaid';
    }

    const nextStatus = this.mapTransactionStatusToPaymentStatus(
      linkedTransaction.status,
    );
    if (
      nextStatus &&
      nextStatus !== SmartBinPaymentStatus.Successful &&
      application.paymentStatus !== nextStatus
    ) {
      await this.smartbinModel.updateOne(
        { _id: application._id },
        { $set: { paymentStatus: nextStatus } },
      );
      return 'synced';
    }

    return 'unpaid';
  }

  private async findPaidTransactionForApplication(application: any) {
    const linkedTransactions = await this.findTransactionsForReferences(
      [application.transactionReference].filter(Boolean),
    );
    const successfulLinked = linkedTransactions.find(
      (transaction) => transaction.status === TransactionStatus.Successful,
    );
    if (successfulLinked) {
      return successfulLinked;
    }

    const claimedReferences = await this.getClaimedPaymentReferences(
      application._id,
    );
    const configuredAmount = await this.serviceChargeService.getAmount(
      ServiceChargeKey.SmartBin,
    );
    const amountCandidates = this.getApplicationAmountCandidates(
      application,
      configuredAmount,
    );
    const createdAt = application.createdAt
      ? new Date(application.createdAt)
      : new Date(0);

    const candidatePayments = await this.transactionModel
      .find({
        userId: application.userId,
        status: TransactionStatus.Successful,
        service: {
          $in: [ServiceType.SmartBinPurchase, ServiceType.WalletCharge],
        },
        createdAt: { $gte: createdAt },
        transactionReference: { $nin: claimedReferences },
        $or: [
          { 'metadata.smartBinApplicationId': { $exists: false } },
          { 'metadata.smartBinApplicationId': null },
          { 'metadata.smartBinApplicationId': String(application._id) },
        ],
      })
      .sort({ createdAt: 1 })
      .lean();

    return (
      candidatePayments.find((transaction) => {
        if (
          transaction.service === ServiceType.SmartBinPurchase &&
          amountCandidates.has(transaction.amount)
        ) {
          return true;
        }

        if (transaction.service !== ServiceType.WalletCharge) {
          return false;
        }

        const metadataReference =
          transaction.metadata?.applicationReference ||
          transaction.metadata?.transactionReference;
        if (
          metadataReference &&
          metadataReference === application.transactionReference
        ) {
          return true;
        }

        if (!amountCandidates.has(transaction.amount)) {
          return false;
        }

        const chargedAt = transaction.createdAt
          ? new Date(transaction.createdAt).getTime()
          : 0;
        const appliedAt = createdAt.getTime();
        const dayMs = 24 * 60 * 60 * 1000;
        return chargedAt >= appliedAt && chargedAt - appliedAt <= dayMs;
      }) || null
    );
  }

  private async findLinkedTransaction(application: any) {
    const transactions = await this.findTransactionsForReferences(
      [application.transactionReference].filter(Boolean),
    );
    return (
      transactions.find(
        (transaction) =>
          transaction.service === ServiceType.SmartBinPurchase,
      ) ||
      transactions[0] ||
      null
    );
  }

  private async findTransactionsForReferences(references: string[]) {
    if (!references.length) {
      return [];
    }

    return this.transactionModel
      .find({
        $or: [
          { transactionReference: { $in: references } },
          { billReference: { $in: references } },
        ],
      })
      .lean();
  }

  private async getClaimedPaymentReferences(applicationId: unknown) {
    const paidApplications = await this.smartbinModel
      .find({
        _id: { $ne: applicationId },
        paymentStatus: SmartBinPaymentStatus.Successful,
      })
      .select('transactionReference')
      .lean();

    return paidApplications
      .map((application) => application.transactionReference)
      .filter(Boolean);
  }

  private getApplicationAmountCandidates(
    application: any,
    configuredAmount?: number,
  ) {
    return new Set(
      [
        application.amount,
        configuredAmount,
        DEFAULT_SMART_BIN_AMOUNT,
        5000,
        100000,
      ].filter((amount) => typeof amount === 'number' && amount > 0),
    );
  }

  private async markApplicationPaid(application: any, paidTransaction: any) {
    const paymentMethod =
      paidTransaction.paymentMethod === TransactionPaymentMethod.Wallet ||
      paidTransaction.service === ServiceType.WalletCharge
        ? SmartBinPaymentMethod.Wallet
        : SmartBinPaymentMethod.AlatByWema;

    await this.transactionModel.updateMany(
      {
        userId: application.userId,
        service: ServiceType.SmartBinPurchase,
        status: { $ne: TransactionStatus.Successful },
        $or: [
          { transactionReference: application.transactionReference },
          { transactionReference: paidTransaction.transactionReference },
          { billReference: application.transactionReference },
        ],
      },
      {
        $set: {
          status: TransactionStatus.Successful,
          completedAt: paidTransaction.completedAt || new Date(),
          paymentMethod:
            paidTransaction.paymentMethod || TransactionPaymentMethod.Wallet,
          ...(paidTransaction.walletId
            ? { walletId: paidTransaction.walletId }
            : {}),
        },
      },
    );

    await this.transactionModel.updateOne(
      { _id: paidTransaction._id },
      {
        $set: {
          'metadata.smartBinApplicationId': String(application._id),
        },
      },
    );

    const updatedApplication = await this.smartbinModel.findOneAndUpdate(
      {
        _id: application._id,
        paymentStatus: { $ne: SmartBinPaymentStatus.Successful },
      },
      {
        $set: {
          paymentStatus: SmartBinPaymentStatus.Successful,
          paymentMethod,
        },
        $push: {
          applicationHistory: {
            timestamp: new Date(),
            status: application.status || SmartbinStatus.Pending,
            description: 'Payment received',
          },
        },
      },
      { new: true },
    );

    if (!updatedApplication) {
      return;
    }

    await this.notifyApplicationPaymentReceived(updatedApplication);
  }

  private async notifyApplicationPaymentReceived(application: {
    _id?: unknown;
    userId: Types.ObjectId | string;
    customerType: UserRole | string;
    email?: string;
    name?: string;
    businessName?: string;
    binId?: string;
    transactionReference?: string;
  }) {
    const contact = await this.inferCustomerContact(
      application.userId as Types.ObjectId,
      application.customerType as UserRole,
    );
    const email = application.email || contact.email;
    const firstName =
      contact.firstName ||
      application.name ||
      application.businessName ||
      'Customer';

    if (email) {
      this.eventEmitter.emit(
        MailNotificationEvents.Application.SmartBinUpdate,
        new SendEmailEvent({
          to: email,
          from: '"LAWMA SMARTBIN" <' + process.env.MAIL_FROM + '>',
          subject: 'SmartBin Application Payment Received',
          context: {
            firstName,
            orderId:
              application.binId ||
              application.transactionReference ||
              String(application._id),
            status: 'Payment received. Your application is awaiting approval.',
          },
        }),
      );
    }

    this.eventEmitter.emit(
      events.notifications.created,
      new NotificationEvent({
        userId: String(application.userId),
        title: 'SmartBin Payment Received',
        text: `Payment for SmartBin application ${
          application.binId || application.transactionReference
        } was received. Your application is awaiting approval.`,
        type: NotificationType.SmartBinUpdate,
      }),
    );
  }

  private withPaymentStatus<T extends Record<string, any>>(application: T) {
    if (!application) {
      return application;
    }

    return {
      ...application,
      paymentStatus: this.resolvePaymentStatus(application),
    };
  }

  private resolvePaymentStatus(application: any) {
    if (
      application?.paymentStatus === SmartBinPaymentStatus.Successful ||
      application?.payment?.status === TransactionStatus.Successful
    ) {
      return SmartBinPaymentStatus.Successful;
    }

    const mappedStatus = this.mapTransactionStatusToPaymentStatus(
      application?.payment?.status,
    );
    if (
      mappedStatus === SmartBinPaymentStatus.Failed ||
      mappedStatus === SmartBinPaymentStatus.Abandoned
    ) {
      return mappedStatus;
    }

    if (
      application?.paymentStatus === SmartBinPaymentStatus.Failed ||
      application?.paymentStatus === SmartBinPaymentStatus.Abandoned
    ) {
      return application.paymentStatus;
    }

    // A pending Smart Bin purchase transaction is created with the application
    // and means payment has not been completed yet.
    return SmartBinPaymentStatus.Unpaid;
  }

  private mapTransactionStatusToPaymentStatus(status?: string) {
    switch (status) {
      case TransactionStatus.Successful:
        return SmartBinPaymentStatus.Successful;
      case TransactionStatus.Pending:
        return SmartBinPaymentStatus.Unpaid;
      case TransactionStatus.Failed:
        return SmartBinPaymentStatus.Failed;
      case TransactionStatus.Abandoned:
        return SmartBinPaymentStatus.Abandoned;
      default:
        return null;
    }
  }

  private async inferCustomerContact(
    userId: Types.ObjectId,
    customerType: UserRole,
  ): Promise<{ firstName: string; email?: string }> {
    let customer: any;
    if (customerType === UserRole.Resident) {
      customer = await this.residentModel
        .findById(userId)
        .select('firstName lastName email')
        .lean();
    } else if (customerType === UserRole.Corporate) {
      customer = await this.corporateModel
        .findById(userId)
        .select('businessName email')
        .lean();
    } else if (customerType === UserRole.Agent) {
      customer = await this.agentModel
        .findById(userId)
        .select('firstName lastName email')
        .lean();
    } else if (customerType === UserRole.Facility) {
      customer = await this.facilityModel
        .findById(userId)
        .select('firstName lastName email')
        .lean();
    }

    if (!customer) {
      return { firstName: 'Customer' };
    }

    if (customerType === UserRole.Corporate) {
      return {
        firstName: customer.businessName || 'Customer',
        email: customer.email,
      };
    }

    return {
      firstName: customer.firstName || 'Customer',
      email: customer.email,
    };
  }
}
