import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";

export const getActiveSharedOrders = query({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const orders = await ctx.db
      .query("sharedOrders")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .filter((q) => q.gt(q.field("expiresAt"), now))
      .collect();

    return await Promise.all(
      orders.map(async (order) => {
        const creator = await ctx.db.get(order.creatorId);
        const participants = await ctx.db
          .query("sharedOrderParticipants")
          .withIndex("by_shared_order", (q) => q.eq("sharedOrderId", order._id))
          .collect();

        // Calculate time constraints
        const timeUntilDeadline = order.orderDeadline ? order.orderDeadline - now : null;
        const isOrderingClosed = order.orderDeadline ? now > order.orderDeadline : false;

        return {
          ...order,
          creator: creator?.name || creator?.email || "Unknown",
          participantCount: participants.length,
          timeUntilDeadline,
          isOrderingClosed,
        };
      })
    );
  },
});

export const createSharedOrder = mutation({
  args: {
    title: v.string(),
    description: v.string(),
    deliveryAddress: v.string(),
    deliveryTime: v.string(),
    maxParticipants: v.number(),
    minOrderAmount: v.number(),
    expiresInHours: v.number(),
    // New time constraint fields
    orderDeadlineInHours: v.optional(v.number()),
    preparationTimeInMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const now = Date.now();
    const expiresAt = now + (args.expiresInHours * 60 * 60 * 1000);
    
    // Calculate order deadline (when participants can no longer add items)
    const orderDeadline = args.orderDeadlineInHours 
      ? now + (args.orderDeadlineInHours * 60 * 60 * 1000)
      : expiresAt - (60 * 60 * 1000); // Default: 1 hour before expiry

    const preparationTime = args.preparationTimeInMinutes || 30; // Default 30 minutes

    const sharedOrderId = await ctx.db.insert("sharedOrders", {
      creatorId: userId,
      title: args.title,
      description: args.description,
      deliveryAddress: args.deliveryAddress,
      deliveryTime: args.deliveryTime,
      maxParticipants: args.maxParticipants,
      currentParticipants: 1,
      minOrderAmount: args.minOrderAmount,
      currentAmount: 0,
      status: "open",
      expiresAt,
      orderDeadline,
      preparationTime: preparationTime * 60 * 1000, // Convert to milliseconds
    });

    // Add creator as first participant
    await ctx.db.insert("sharedOrderParticipants", {
      sharedOrderId,
      userId,
      totalAmount: 0,
      joinedAt: now,
      deliveryAddress: args.deliveryAddress,
    });

    return sharedOrderId;
  },
});

export const joinSharedOrder = mutation({
  args: {
    sharedOrderId: v.id("sharedOrders"),
    deliveryAddress: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const sharedOrder = await ctx.db.get(args.sharedOrderId);
    if (!sharedOrder) throw new Error("Shared order not found");

    if (sharedOrder.status !== "open") {
      throw new Error("Shared order is no longer open");
    }

    // Check time constraints
    const now = Date.now();
    if (sharedOrder.orderDeadline && now > sharedOrder.orderDeadline) {
      throw new Error("Order deadline has passed. No new participants can join.");
    }

    if (sharedOrder.currentParticipants >= sharedOrder.maxParticipants) {
      throw new Error("Shared order is full");
    }

    // Check if user already joined
    const existingParticipant = await ctx.db
      .query("sharedOrderParticipants")
      .withIndex("by_shared_order", (q) => q.eq("sharedOrderId", args.sharedOrderId))
      .filter((q) => q.eq(q.field("userId"), userId))
      .first();

    if (existingParticipant) {
      throw new Error("You have already joined this order");
    }

    await ctx.db.insert("sharedOrderParticipants", {
      sharedOrderId: args.sharedOrderId,
      userId,
      totalAmount: 0,
      joinedAt: now,
      deliveryAddress: args.deliveryAddress,
    });

    await ctx.db.patch(args.sharedOrderId, {
      currentParticipants: sharedOrder.currentParticipants + 1,
    });
  },
});

export const addItemToSharedOrder = mutation({
  args: {
    sharedOrderId: v.id("sharedOrders"),
    productId: v.id("products"),
    quantity: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const sharedOrder = await ctx.db.get(args.sharedOrderId);
    if (!sharedOrder || sharedOrder.status !== "open") {
      throw new Error("Shared order is not available");
    }

    // Check time constraints
    const now = Date.now();
    if (sharedOrder.orderDeadline && now > sharedOrder.orderDeadline) {
      throw new Error("Order deadline has passed. No more items can be added.");
    }

    // Check if user is participant
    const participant = await ctx.db
      .query("sharedOrderParticipants")
      .withIndex("by_shared_order", (q) => q.eq("sharedOrderId", args.sharedOrderId))
      .filter((q) => q.eq(q.field("userId"), userId))
      .first();

    if (!participant) {
      throw new Error("You must join the shared order first");
    }

    const existingItem = await ctx.db
      .query("sharedOrderItems")
      .withIndex("by_user_and_order", (q) => q.eq("userId", userId).eq("sharedOrderId", args.sharedOrderId))
      .filter((q) => q.eq(q.field("productId"), args.productId))
      .first();

    const itemTotal = product.price * args.quantity;

    if (existingItem) {
      const newQuantity = existingItem.quantity + args.quantity;
      const newTotal = product.price * newQuantity;
      
      await ctx.db.patch(existingItem._id, {
        quantity: newQuantity,
        price: newTotal,
      });

      // Update participant total
      const oldItemTotal = existingItem.price;
      await ctx.db.patch(participant._id, {
        totalAmount: participant.totalAmount - oldItemTotal + newTotal,
      });

      // Update shared order total
      await ctx.db.patch(args.sharedOrderId, {
        currentAmount: sharedOrder.currentAmount - oldItemTotal + newTotal,
      });
    } else {
      await ctx.db.insert("sharedOrderItems", {
        sharedOrderId: args.sharedOrderId,
        userId,
        productId: args.productId,
        quantity: args.quantity,
        price: itemTotal,
      });

      // Update participant total
      await ctx.db.patch(participant._id, {
        totalAmount: participant.totalAmount + itemTotal,
      });

      // Update shared order total
      await ctx.db.patch(args.sharedOrderId, {
        currentAmount: sharedOrder.currentAmount + itemTotal,
      });
    }
  },
});

export const getSharedOrderDetails = query({
  args: { sharedOrderId: v.id("sharedOrders") },
  handler: async (ctx, args) => {
    const sharedOrder = await ctx.db.get(args.sharedOrderId);
    if (!sharedOrder) return null;

    const participants = await ctx.db
      .query("sharedOrderParticipants")
      .withIndex("by_shared_order", (q) => q.eq("sharedOrderId", args.sharedOrderId))
      .collect();

    const participantsWithDetails = await Promise.all(
      participants.map(async (participant) => {
        const user = await ctx.db.get(participant.userId);
        const items = await ctx.db
          .query("sharedOrderItems")
          .withIndex("by_user_and_order", (q) => 
            q.eq("userId", participant.userId).eq("sharedOrderId", args.sharedOrderId)
          )
          .collect();

        const itemsWithProducts = await Promise.all(
          items.map(async (item) => {
            const product = await ctx.db.get(item.productId);
            return { ...item, product };
          })
        );

        return {
          ...participant,
          user: user?.name || user?.email || "Unknown",
          items: itemsWithProducts,
        };
      })
    );

    const creator = await ctx.db.get(sharedOrder.creatorId);

    // Calculate time constraints
    const now = Date.now();
    const timeUntilDeadline = sharedOrder.orderDeadline ? sharedOrder.orderDeadline - now : null;
    const isOrderingClosed = sharedOrder.orderDeadline ? now > sharedOrder.orderDeadline : false;

    return {
      ...sharedOrder,
      creator: creator?.name || creator?.email || "Unknown",
      participants: participantsWithDetails,
      timeUntilDeadline,
      isOrderingClosed,
    };
  },
});

export const getMySharedOrders = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const participations = await ctx.db
      .query("sharedOrderParticipants")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    return await Promise.all(
      participations.map(async (participation) => {
        const sharedOrder = await ctx.db.get(participation.sharedOrderId);
        const creator = sharedOrder ? await ctx.db.get(sharedOrder.creatorId) : null;
        
        return {
          ...participation,
          sharedOrder,
          creator: creator?.name || creator?.email || "Unknown",
        };
      })
    );
  },
});

// Confirm shared order (move to preparation phase)
export const confirmSharedOrder = mutation({
  args: { sharedOrderId: v.id("sharedOrders") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const sharedOrder = await ctx.db.get(args.sharedOrderId);
    if (!sharedOrder) throw new Error("Shared order not found");

    // Only creator can confirm
    if (sharedOrder.creatorId !== userId) {
      throw new Error("Only the order creator can confirm the order");
    }

    if (sharedOrder.status !== "open") {
      throw new Error("Order cannot be confirmed in current status");
    }

    if (sharedOrder.currentAmount < sharedOrder.minOrderAmount) {
      throw new Error("Minimum order amount not reached");
    }

    const now = Date.now();
    const estimatedDeliveryTime = now + (sharedOrder.preparationTime || 30 * 60 * 1000);

    await ctx.db.patch(args.sharedOrderId, {
      status: "confirmed",
      estimatedDeliveryTime,
    });

    // Send notifications to all participants
    const participants = await ctx.db
      .query("sharedOrderParticipants")
      .withIndex("by_shared_order", (q) => q.eq("sharedOrderId", args.sharedOrderId))
      .collect();

    for (const participant of participants) {
      await ctx.db.insert("notifications", {
        userId: participant.userId,
        sharedOrderId: args.sharedOrderId,
        type: "order_confirmed",
        title: "✅ Order Confirmed!",
        message: "Your group order has been confirmed and is being prepared. You'll receive updates as it progresses.",
        isRead: false,
        createdAt: now,
      });
    }
  },
});
