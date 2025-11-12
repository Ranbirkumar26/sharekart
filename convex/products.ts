import { query, mutation } from "./_generated/server";
import { v } from "convex/values";

export const getCategories = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("categories").collect();
  },
});

export const getProductsByCategory = query({
  args: { categoryId: v.id("categories") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("products")
      .withIndex("by_category", (q) => q.eq("categoryId", args.categoryId))
      .collect();
  },
});

export const getAllProducts = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("products").collect();
  },
});

export const searchProducts = query({
  args: { searchTerm: v.string() },
  handler: async (ctx, args) => {
    const products = await ctx.db.query("products").collect();
    return products.filter(product => 
      product.name.toLowerCase().includes(args.searchTerm.toLowerCase()) ||
      product.description.toLowerCase().includes(args.searchTerm.toLowerCase())
    );
  },
});

// Seed data
export const seedData = mutation({
  args: {},
  handler: async (ctx) => {
    // Check if data already exists
    const existingCategories = await ctx.db.query("categories").collect();
    if (existingCategories.length > 0) {
      return "Data already seeded";
    }

    // Create categories
    const fruitsId = await ctx.db.insert("categories", {
      name: "Fruits & Vegetables",
      image: "🥬",
      description: "Fresh fruits and vegetables"
    });

    const dairyId = await ctx.db.insert("categories", {
      name: "Dairy & Eggs",
      image: "🥛",
      description: "Milk, eggs, and dairy products"
    });

    const snacksId = await ctx.db.insert("categories", {
      name: "Snacks",
      image: "🍿",
      description: "Chips, cookies, and snacks"
    });

    const beveragesId = await ctx.db.insert("categories", {
      name: "Beverages",
      image: "🥤",
      description: "Soft drinks, juices, and water"
    });

    // Create products
    const products = [
      // Fruits & Vegetables
      { name: "Bananas", description: "Fresh yellow bananas", price: 40, categoryId: fruitsId, image: "🍌", unit: "kg", inStock: true },
      { name: "Apples", description: "Red delicious apples", price: 120, categoryId: fruitsId, image: "🍎", unit: "kg", inStock: true },
      { name: "Tomatoes", description: "Fresh red tomatoes", price: 60, categoryId: fruitsId, image: "🍅", unit: "kg", inStock: true },
      { name: "Onions", description: "Fresh onions", price: 30, categoryId: fruitsId, image: "🧅", unit: "kg", inStock: true },
      
      // Dairy & Eggs
      { name: "Milk", description: "Fresh cow milk", price: 60, categoryId: dairyId, image: "🥛", unit: "liter", inStock: true },
      { name: "Eggs", description: "Farm fresh eggs", price: 80, categoryId: dairyId, image: "🥚", unit: "dozen", inStock: true },
      { name: "Butter", description: "Creamy butter", price: 120, categoryId: dairyId, image: "🧈", unit: "pack", inStock: true },
      
      // Snacks
      { name: "Chips", description: "Crispy potato chips", price: 20, categoryId: snacksId, image: "🍟", unit: "pack", inStock: true },
      { name: "Cookies", description: "Chocolate chip cookies", price: 50, categoryId: snacksId, image: "🍪", unit: "pack", inStock: true },
      { name: "Biscuits", description: "Tea time biscuits", price: 30, categoryId: snacksId, image: "🍘", unit: "pack", inStock: true },
      
      // Beverages
      { name: "Coca Cola", description: "Refreshing cola drink", price: 40, categoryId: beveragesId, image: "🥤", unit: "bottle", inStock: true },
      { name: "Orange Juice", description: "Fresh orange juice", price: 80, categoryId: beveragesId, image: "🧃", unit: "bottle", inStock: true },
      { name: "Water Bottle", description: "Pure drinking water", price: 20, categoryId: beveragesId, image: "💧", unit: "bottle", inStock: true },
    ];

    for (const product of products) {
      await ctx.db.insert("products", product);
    }

    return "Data seeded successfully";
  },
});
