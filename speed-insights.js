// Vercel Speed Insights initialization for vanilla JavaScript
// This module imports and initializes Speed Insights for the Smart Laundry application

import { injectSpeedInsights } from '@vercel/speed-insights';

// Initialize Speed Insights
// The injectSpeedInsights function will automatically track web vitals and performance metrics
injectSpeedInsights({
  debug: false, // Set to true to see debug logs in development
});
