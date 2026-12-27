'use strict';
// Model tool calling definitions for Kestrel voice and text commands.
// These replace the regex-based intent gating with model tool calling.

// Tool: look_at_screen - Analyze what the user is looking at on screen
const TOOL_LOOK_AT_SCREEN = {
  name: 'look_at_screen',
  description: 'Analyze the current screen content to identify windows, controls, and what the user might be interacting with. Returns grounded screen context.',
  parameters: {
    type: 'object',
    properties: {
      focus: { type: 'string', description: 'Optional focus area or question about the screen' }
    },
    required: [],
    additionalProperties: false
  }
};

// Tool: open_app - Launch or switch to an application by name
const TOOL_OPEN_APP = {
  name: 'open_app',
  description: 'Launch or switch to a desktop application by name. The app name should match an installed application.',
  parameters: {
    type: 'object',
    properties: {
      appName: { type: 'string', description: 'Name of the application to open or switch to' }
    },
    required: ['appName'],
    additionalProperties: false
  }
};

// Tool: get_time - Get the current time
const TOOL_GET_TIME = {
  name: 'get_time',
  description: 'Get the current time. Useful for scheduling, reminders, or time-related queries.',
  parameters: {
    type: 'object',
    properties: {
      timezone: { type: 'string', description: 'Optional timezone (e.g., "UTC", "America/New_York")' }
    },
    required: [],
    additionalProperties: false
  }
};

// Tool: create_reminder - Create a reminder or alarm
const TOOL_CREATE_REMINDER = {
  name: 'create_reminder',
  description: 'Create a reminder or alarm for a specific time or action. Can be set for relative time (e.g., "in 30 minutes") or absolute time.',
  parameters: {
    type: 'object',
    properties: {
      message: { type: 'string', description: 'Reminder message text' },
      minutesFromNow: { type: 'integer', description: 'Minutes from now to trigger the reminder' },
      atTime: { type: 'string', description: 'Absolute time for the reminder (HH:MM format)' },
      when: { type: 'string', description: 'Natural language time description (e.g., "after lunch", "before dinner")' }
    },
    required: ['message'],
    additionalProperties: false
  }
};

// Tool: get_clipboard - Get current clipboard content
const TOOL_GET_CLIPBOARD = {
  name: 'get_clipboard',
  description: 'Get the current clipboard content. Useful for paste operations or retrieving copied text.',
  parameters: {
    type: 'object',
    properties: {
      format: { type: 'string', description: 'Optional format filter (text, image, html)' }
    },
    required: [],
    additionalProperties: false
  }
};

// Tool: send_text - Type/send text to the current application
const TOOL_SEND_TEXT = {
  name: 'send_text',
  description: 'Type or send text to the current active application. Useful for composing messages, searching, or filling forms.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Text to type or send' }
    },
    required: ['text'],
    additionalProperties: false
  }
};

// Tool: take_screenshot - Take a screenshot of the screen
const TOOL_TAKE_SCREENSHOT = {
  name: 'take_screenshot',
  description: 'Take a screenshot of the current screen or a specific region. Returns image data for further analysis.',
  parameters: {
    type: 'object',
    properties: {
      region: { type: 'object', description: 'Optional region {x, y, width, height} to capture' },
      filename: { type: 'string', description: 'Optional filename to save the screenshot' }
    },
    required: [],
    additionalProperties: false
  }
};

// Tool: set_reminder - Alias for create_reminder
const TOOL_SET_REMINDER = {
  name: 'set_reminder',
  description: 'Set a reminder or alarm. Alias for create_reminder.',
  parameters: {
    type: 'object',
    properties: {
      message: { type: 'string', description: 'Reminder message text' },
      minutesFromNow: { type: 'integer', description: 'Minutes from now to trigger the reminder' },
      atTime: { type: 'string', description: 'Absolute time for the reminder (HH:MM format)' }
    },
    required: ['message'],
    additionalProperties: false
  }
};

// Tool: open_url - Open a web address in the default browser
const TOOL_OPEN_URL = {
  name: 'open_url',
  description: 'Open a web address in the default browser. Use https:// URLs.',
  parameters: {
    type: 'object',
    properties: { url: { type: 'string', description: 'The full web address to open' } },
    required: ['url'],
    additionalProperties: false
  }
};

// Tool: search_web - Open web search results for a query
const TOOL_SEARCH_WEB = {
  name: 'search_web',
  description: 'Search the web for a query and open the result page in the default browser.',
  parameters: {
    type: 'object',
    properties: { query: { type: 'string', description: 'What to search for' } },
    required: ['query'],
    additionalProperties: false
  }
};

// Tool: click_text - Click a visible button or link matched by its label
const TOOL_CLICK_TEXT = {
  name: 'click_text',
  description: 'Click a button, link or control on screen whose visible label matches the text. If several match, the user is asked to choose.',
  parameters: {
    type: 'object',
    properties: { label: { type: 'string', description: 'Visible label of the control to click' } },
    required: ['label'],
    additionalProperties: false
  }
};

// Tool: type_text - Type literal text into the focused field
const TOOL_TYPE_TEXT = {
  name: 'type_text',
  description: 'Type literal text into the focused field of the current app or browser.',
  parameters: {
    type: 'object',
    properties: { text: { type: 'string', description: 'The text to type' } },
    required: ['text'],
    additionalProperties: false
  }
};

// Map tool names to their definitions
const TOOL_DEFINITIONS = {
  look_at_screen: TOOL_LOOK_AT_SCREEN,
  open_app: TOOL_OPEN_APP,
  open_url: TOOL_OPEN_URL,
  search_web: TOOL_SEARCH_WEB,
  click_text: TOOL_CLICK_TEXT,
  type_text: TOOL_TYPE_TEXT,
  get_time: TOOL_GET_TIME,
  create_reminder: TOOL_CREATE_REMINDER,
  get_clipboard: TOOL_GET_CLIPBOARD,
  send_text: TOOL_SEND_TEXT,
  take_screenshot: TOOL_TAKE_SCREENSHOT,
  set_reminder: TOOL_SET_REMINDER
};

// Get all tool definitions for model consumption
function getAllToolDefinitions() {
  return Object.values(TOOL_DEFINITIONS);
}

// Get a specific tool definition
function getToolDefinition(toolName) {
  return TOOL_DEFINITIONS[toolName] || null;
}

// Check if a tool is available
function isToolAvailable(toolName) {
  return toolName in TOOL_DEFINITIONS;
}

// Compact list for model tool definitions (no extra fields).
function getAgentToolList() {
  return getAllToolDefinitions().map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
}

module.exports = {
  TOOL_DEFINITIONS,
  getAgentToolList,
  getAllToolDefinitions,
  getToolDefinition,
  isToolAvailable,
  TOOL_LOOK_AT_SCREEN,
  TOOL_OPEN_APP,
  TOOL_GET_TIME,
  TOOL_CREATE_REMINDER,
  TOOL_GET_CLIPBOARD,
  TOOL_SEND_TEXT,
  TOOL_TAKE_SCREENSHOT,
  TOOL_SET_REMINDER
};