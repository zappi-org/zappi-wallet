/**
 * Composition root for ContactUseCase
 */

import { ContactService } from '@/core/services/contact.service'
import type { ContactUseCase } from '@/core/ports/driving/contact.usecase'
import type { ContactRepository } from '@/core/ports/driven/contact.repository.port'
import type { EventBus } from '@/core/events/event-bus'

export function createContactService(
  contactRepo: ContactRepository,
  eventBus: EventBus,
): ContactUseCase {
  return new ContactService(contactRepo, eventBus)
}
