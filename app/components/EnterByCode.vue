<script setup lang="ts">
import type { FormError, FormSubmitEvent } from '@nuxt/ui';

interface Schema {
  code: string;
}

const validate = (state: Partial<Schema>): FormError[] => {
  if (!state.code) return [{ name: 'code', message: 'El codigo es requerido' }];
  if (state.code.trim().length < 6) return [{ name: 'code', message: 'Tienen que ser 6 caracteres como minimo' }];
  return [];
};

const state = reactive<Partial<Schema>>({
  code: undefined
});

const loading = ref(false);
const error = ref<string>('');

const onSubmit = async (event: FormSubmitEvent<Schema>) => {
  const roomCode = event.data.code.trim().toUpperCase();

  loading.value = true;
  error.value = '';

  try {
    const response = await $fetch(`/api/rooms/${roomCode}`) as { success: boolean };
    if (response.success) navigateTo(`/room/${roomCode}`);
  }
  catch {
    error.value = 'No se ha encontrado esa sala';
  }
  finally {
    loading.value = false;
  }
};
</script>

<template>
  <UForm
    ref="form"
    :validate="validate"
    :state="state"
    :validate-on="['change']"
    class="flex gap-2 items-center"
    @submit="onSubmit"
  >
    <UFormField
      ref="codeField"
      name="code"
      label="Codigo"
      class="w-full"
      :error="error ? error : undefined"
      required
    >
      <div class="flex gap-2 items-center">
        <UInput
          v-model="state.code"
          placeholder="ABC234"
          class="w-full"
        />
        <UButton
          :loading="loading"
          type="submit"
          variant="outline"
        >
          Entrar
        </UButton>
      </div>
    </UFormField>
  </UForm>

  <!-- Divider -->
  <div class="my-4 flex items-center gap-3">
    <div class="flex-1 border-t border-default" />
    <ProseP class="text-dimmed text-sm my-0">
      o
    </ProseP>
    <div class="flex-1 border-t border-default" />
  </div>

  <!-- Public rooms list -->
  <PublicRoomsList />
</template>
