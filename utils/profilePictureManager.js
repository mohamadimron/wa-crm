/**
 * Profile Picture Manager for WhatsApp Web CRM
 * Handles fetching and displaying profile pictures using whatsapp-web.js
 */

class ProfilePictureManager {
  constructor(whatsappClient) {
    this.client = whatsappClient;
    this.profileCache = new Map(); // Cache for profile pictures to improve performance
    this.loadingPromises = new Map(); // Track ongoing requests to prevent duplicate calls
  }

  /**
   * Get profile picture URL for a contact
   * @param {string} contactId - The contact ID to get profile picture for
   * @returns {Promise<string|null>} - Profile picture URL or null if not available
   */
  async getProfilePicture(contactId) {
    // Check if we have it in cache first
    if (this.profileCache.has(contactId)) {
      const cached = this.profileCache.get(contactId);
      const now = Date.now();
      
      // Return cached if it's not expired (cache for 10 minutes)
      if (now - cached.timestamp < 10 * 60 * 1000) {
        return cached.url;
      }
    }

    // Check if there's already a loading promise for this contact
    if (this.loadingPromises.has(contactId)) {
      // Wait for the existing promise to resolve
      return await this.loadingPromises.get(contactId);
    }

    // Create a new promise for this request
    const loadPromise = this._fetchProfilePicture(contactId);
    this.loadingPromises.set(contactId, loadPromise);

    try {
      const profileUrl = await loadPromise;
      
      // Cache the result
      this.profileCache.set(contactId, {
        url: profileUrl,
        timestamp: Date.now()
      });
      
      return profileUrl;
    } finally {
      // Remove the loading promise when done
      this.loadingPromises.delete(contactId);
    }
  }

  /**
   * Internal method to fetch profile picture from WhatsApp
   * @param {string} contactId - The contact ID to fetch profile picture for
   * @returns {Promise<string|null>} - Profile picture URL or null if not available
   * @private
   */
  async _fetchProfilePicture(contactId) {
    try {
      // Get the contact object
      const contact = await this.client.getContactById(contactId);
      if (!contact) {
        console.warn(`Could not find contact for ID: ${contactId}`);
        return null;
      }

      // Get profile picture URL using the contact's method
      const profilePicUrl = await contact.getProfilePicUrl();
      
      if (profilePicUrl) {
        return profilePicUrl;
      } else {
        console.log(`No profile picture found for contact: ${contactId}`);
        return null;
      }
    } catch (error) {
      // Handle specific errors related to browser context
      if (error.message.includes('Runtime.callFunctionOn') ||
          error.message.includes('Promise was collected') ||
          error.message.includes('Cannot read properties') ||
          error.message.includes('Execution context was destroyed') ||
          error.message.includes('Target closed') ||
          error.message.includes('Page closed')) {
        console.warn(`Browser context error getting profile picture for ${contactId}:`, error.message);
        return null;
      } else {
        console.error(`Error getting profile picture for ${contactId}:`, error.message);
        return null;
      }
    }
  }

  /**
   * Update chat list item with profile picture
   * @param {HTMLElement} chatItemElement - The chat list item element to update
   * @param {string} contactId - The contact ID
   * @param {string} displayName - The display name for fallback
   */
  async updateChatItemWithProfilePic(chatItemElement, contactId, displayName) {
    try {
      const profilePicUrl = await this.getProfilePicture(contactId);
      
      // Find the avatar element in the chat item
      const avatarElement = chatItemElement.querySelector('.avatar');
      if (avatarElement) {
        if (profilePicUrl) {
          // Use the actual profile picture
          avatarElement.style.backgroundImage = `url('${profilePicUrl}')`;
        } else {
          // Fallback to UI Avatars with the contact name
          const fallbackUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff&size=32`;
          avatarElement.style.backgroundImage = `url('${fallbackUrl}')`;
        }
      }
    } catch (error) {
      console.error('Error updating chat item with profile picture:', error);
      
      // Fallback to UI Avatars on error
      const avatarElement = chatItemElement.querySelector('.avatar');
      if (avatarElement) {
        const fallbackUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff&size=32`;
        avatarElement.style.backgroundImage = `url('${fallbackUrl}')`;
      }
    }
  }

  /**
   * Create a profile picture element for chat list
   * @param {string} contactId - The contact ID
   * @param {string} displayName - The display name for fallback
   * @param {Object} options - Additional options for the avatar
   * @returns {Promise<HTMLElement>} - The avatar element
   */
  async createProfilePicElement(contactId, displayName, options = {}) {
    const {
      size = '32',
      className = 'avatar avatar-sm',
      style = ''
    } = options;

    const avatarElement = document.createElement('span');
    avatarElement.className = className;
    avatarElement.style = style;

    try {
      const profilePicUrl = await this.getProfilePicture(contactId);
      
      if (profilePicUrl) {
        // Use the actual profile picture
        avatarElement.style.backgroundImage = `url('${profilePicUrl}')`;
      } else {
        // Fallback to UI Avatars with the contact name
        const fallbackUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff&size=${size}`;
        avatarElement.style.backgroundImage = `url('${fallbackUrl}')`;
      }
    } catch (error) {
      console.error('Error creating profile picture element:', error);
      
      // Fallback to UI Avatars on error
      const fallbackUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff&size=${size}`;
      avatarElement.style.backgroundImage = `url('${fallbackUrl}')`;
    }

    return avatarElement;
  }

  /**
   * Preload profile pictures for a list of contacts
   * @param {Array<string>} contactIds - Array of contact IDs to preload
   */
  async preloadProfilePictures(contactIds) {
    const promises = contactIds.map(contactId => this.getProfilePicture(contactId));
    await Promise.allSettled(promises); // Use Promise.allSettled to handle individual failures
  }

  /**
   * Clear the profile picture cache
   */
  clearCache() {
    this.profileCache.clear();
    this.loadingPromises.clear();
  }

  /**
   * Get cached profile picture if available (synchronous)
   * @param {string} contactId - The contact ID
   * @returns {string|null} - Cached profile picture URL or null
   */
  getCachedProfilePic(contactId) {
    if (this.profileCache.has(contactId)) {
      const cached = this.profileCache.get(contactId);
      const now = Date.now();
      
      // Return cached if it's not expired (cache for 10 minutes)
      if (now - cached.timestamp < 10 * 60 * 1000) {
        return cached.url;
      } else {
        // Remove expired cache
        this.profileCache.delete(contactId);
      }
    }
    
    return null;
  }
}

module.exports = ProfilePictureManager;